//! `OpenRouter` and Ollama (spec 11.16). They have no official Rust SDK, so this adapter sends JSON
//! over HTTP. `OpenRouter` has free models. Ollama runs models on this computer.

use std::time::Duration;

use datara_domain::ai::AiModel;
use datara_domain::error::{DomainError, ErrorCode};
use reqwest::{Client, RequestBuilder, StatusCode};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use super::no_answer;

/// The model that `OpenRouter` selects from its free models.
const FREE_ROUTER: &str = "openrouter/free";

/// A model on a computer without a GPU can need some minutes.
const TIMEOUT: Duration = Duration::from_mins(10);
/// A model on a computer without a graphics card writes about four words each second.
const LOCAL_TIMEOUT: Duration = Duration::from_mins(40);

/// The largest answer, with the thinking of the model.
const MAX_ANSWER_TOKENS: u32 = 16_000;

/// What a model must do.
#[derive(Debug)]
pub struct Task<'a> {
    pub system: &'a str,
    /// The text that explains the JSON object, for a model that reads the schema badly.
    pub format: &'a str,
    pub schema: Value,
    pub text: String,
}

/// The addresses of the two servers.
#[derive(Debug, Clone)]
pub struct ChatApi {
    openrouter: String,
    ollama: String,
}

impl Default for ChatApi {
    fn default() -> Self {
        Self {
            openrouter: "https://openrouter.ai/api/v1".to_owned(),
            // shortcut: only the standard address, add a setting when Ollama runs on another computer.
            ollama: "http://127.0.0.1:11434".to_owned(),
        }
    }
}

#[derive(Deserialize)]
struct RouterModels {
    data: Vec<RouterModel>,
}

#[derive(Deserialize)]
struct RouterModel {
    id: String,
    name: String,
    pricing: Pricing,
    #[serde(default)]
    supported_parameters: Vec<String>,
    architecture: Architecture,
}

#[derive(Deserialize)]
struct Pricing {
    prompt: String,
    completion: String,
}

#[derive(Deserialize)]
struct Architecture {
    #[serde(default)]
    output_modalities: Vec<String>,
}

#[derive(Deserialize)]
struct RouterAnswer {
    choices: Vec<Choice>,
}

#[derive(Deserialize)]
struct Choice {
    message: Message,
}

#[derive(Deserialize)]
struct Message {
    content: Option<String>,
}

#[derive(Deserialize)]
struct OllamaModels {
    models: Vec<OllamaModel>,
}

#[derive(Deserialize)]
struct OllamaModel {
    name: String,
    /// An old version of Ollama does not send it.
    capabilities: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct OllamaAnswer {
    message: Message,
}

impl ChatApi {
    /// The text models of `OpenRouter` that can answer with a JSON schema. The free ones are first.
    pub async fn openrouter_models(&self) -> Result<Vec<AiModel>, DomainError> {
        let request = client(false)?.get(format!("{}/models", self.openrouter));
        let list: RouterModels = send(request, router_message).await?;
        let mut models: Vec<AiModel> = list
            .data
            .into_iter()
            .filter(|m| {
                // `ask_openrouter` sends these parameters.
                ["structured_outputs", "max_tokens"]
                    .iter()
                    .all(|name| m.supported_parameters.iter().any(|p| p == name))
            })
            .filter(|m| m.architecture.output_modalities == ["text"] && !m.id.ends_with(":batch"))
            .map(|m| AiModel {
                free: is_zero(&m.pricing.prompt) && is_zero(&m.pricing.completion),
                id: m.id,
                name: m.name,
            })
            .collect();
        models.sort_by_key(|m| (m.id != FREE_ROUTER, !m.free, m.name.to_lowercase()));
        Ok(models)
    }

    /// The models that the user downloaded with Ollama.
    pub async fn ollama_models(&self) -> Result<Vec<AiModel>, DomainError> {
        let request = client(true)?.get(format!("{}/api/tags", self.ollama));
        let list: OllamaModels = send(request, ollama_message).await?;
        let models: Vec<AiModel> = list
            .models
            .into_iter()
            // A model without `completion` makes vectors. It cannot answer.
            .filter(|m| {
                m.capabilities
                    .as_ref()
                    .is_none_or(|c| c.iter().any(|name| name == "completion"))
            })
            .map(|m| AiModel {
                id: m.name.clone(),
                name: m.name,
                free: true,
            })
            .collect();
        if models.is_empty() {
            return Err(provider_error(
                "Ollama has no models. Get one with the command `ollama pull qwen3.5`.",
            ));
        }
        Ok(models)
    }

    pub async fn ask_openrouter<T: DeserializeOwned>(
        &self,
        key: &str,
        model: &str,
        task: &Task<'_>,
    ) -> Result<T, DomainError> {
        let body = json!({
            "model": model,
            "messages": messages(task),
            "max_tokens": MAX_ANSWER_TOKENS,
            "response_format": {
                "type": "json_schema",
                "json_schema": { "name": "reply", "strict": true, "schema": task.schema },
            },
            // Without this, a server that ignores the schema can get the question.
            "provider": { "require_parameters": true },
        });
        let request = client(false)?
            .post(format!("{}/chat/completions", self.openrouter))
            .bearer_auth(key)
            .json(&body);
        let answer: RouterAnswer = send(request, router_message).await?;
        let content = answer.choices.into_iter().next();
        parse(content.and_then(|c| c.message.content).as_deref())
    }

    pub async fn ask_ollama<T: DeserializeOwned>(
        &self,
        model: &str,
        task: &Task<'_>,
    ) -> Result<T, DomainError> {
        let body = json!({
            "model": model,
            "messages": messages(task),
            "stream": false,
            "think": false,
            "format": task.schema,
            "options": { "num_ctx": context_tokens(task) },
        });
        let request = client(true)?
            .post(format!("{}/api/chat", self.ollama))
            .json(&body);
        let answer: OllamaAnswer = send(request, ollama_message).await?;
        parse(answer.message.content.as_deref())
    }
}

/// `local` ignores the proxy of the system, because the server is on this computer.
fn client(local: bool) -> Result<Client, DomainError> {
    let mut builder = Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(if local { LOCAL_TIMEOUT } else { TIMEOUT });
    if local {
        builder = builder.no_proxy();
    }
    builder.build().map_err(|error| {
        tracing::warn!(%error, "the HTTP client failed");
        provider_error("Datara cannot start a connection.")
    })
}

/// Sends a request and reads its JSON. `message` explains a failure. `None` is no connection.
async fn send<T: DeserializeOwned>(
    request: RequestBuilder,
    message: fn(Option<StatusCode>) -> &'static str,
) -> Result<T, DomainError> {
    // The text of these errors can have the address, but never the key.
    let response = request.send().await.map_err(|error| {
        tracing::warn!(%error, "the AI request failed");
        provider_error(message(None))
    })?;
    let status = response.status();
    if !status.is_success() {
        tracing::warn!(%status, "the AI request failed");
        return Err(provider_error(message(Some(status))));
    }
    response.json().await.map_err(|error| {
        tracing::warn!(%error, "the AI provider sent an answer with another format");
        no_answer()
    })
}

fn router_message(status: Option<StatusCode>) -> &'static str {
    match status.map(|s| s.as_u16()) {
        None => "Datara cannot connect to OpenRouter. Check the internet connection.",
        Some(401) => "The API key is not correct. Enter it again.",
        Some(402) => "The OpenRouter account has no credit for this model. Select a free model.",
        Some(403 | 404) => {
            "Your OpenRouter account cannot use this model. Select another model, or check the privacy settings of the account."
        }
        Some(408 | 429) => {
            "The model has too many requests at this time. Try again later or select another model."
        }
        Some(_) => "OpenRouter gave an error. Try again later or select another model.",
    }
}

fn ollama_message(status: Option<StatusCode>) -> &'static str {
    match status.map(|s| s.as_u16()) {
        None => "Datara cannot connect to Ollama. Install it from ollama.com and start it.",
        Some(404) => "Ollama does not have this model. Select another model.",
        Some(_) => {
            "Ollama gave an error. The model can be too large for this computer. Select a smaller model."
        }
    }
}

fn provider_error(message: &str) -> DomainError {
    DomainError::new(ErrorCode::AiProviderError, message)
}

fn messages(task: &Task<'_>) -> Value {
    json!([
        { "role": "system", "content": format!("{} {}", task.system, task.format) },
        { "role": "user", "content": task.text },
    ])
}

/// The schema of an answer to a question.
pub fn reply_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "answer": { "type": "string", "description": "The answer to the question." },
            "sql": {
                "type": ["string", "null"],
                "description": "One SQL SELECT query on the table `data`, or null if a query does not help.",
            },
        },
        "required": ["answer", "sql"],
        "additionalProperties": false,
    })
}

/// The context size for a question. Ollama cuts a longer text without a message. A power of two
/// keeps the size equal for most questions, so Ollama does not load the model again.
fn context_tokens(task: &Task<'_>) -> usize {
    ((task.system.len() + task.text.len()) / 3 + 4_096)
        .next_power_of_two()
        .max(8_192)
}

/// Prices are text, for example `"0.0000003"`.
fn is_zero(price: &str) -> bool {
    price.parse::<f64>() == Ok(0.0)
}

/// Reads the JSON object of an answer. Some models put it in a Markdown block.
fn parse<T: DeserializeOwned>(content: Option<&str>) -> Result<T, DomainError> {
    let content = content.unwrap_or_default();
    let object = content
        .find('{')
        .zip(content.rfind('}'))
        .and_then(|(start, end)| content.get(start..=end))
        .unwrap_or_default();
    serde_json::from_str(object).map_err(|error| {
        tracing::warn!(%error, "the AI reply is not JSON");
        no_answer()
    })
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread::{self, JoinHandle};

    use super::super::{Reply, question};
    use super::*;

    /// A server that answers one request and returns the text of that request.
    fn serve(status: &str, body: &Value) -> (ChatApi, JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let body = body.to_string();
        let response = format!(
            "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        );
        let request = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut text = Vec::new();
            let mut part = [0; 4_096];
            loop {
                let count = stream.read(&mut part).unwrap();
                text.extend_from_slice(&part[..count]);
                let request = String::from_utf8_lossy(&text).to_lowercase();
                if let Some((head, rest)) = request.split_once("\r\n\r\n") {
                    let length = head
                        .split("content-length: ")
                        .nth(1)
                        .and_then(|t| t.lines().next()?.parse().ok())
                        .unwrap_or(0);
                    if rest.len() >= length {
                        break;
                    }
                }
            }
            stream.write_all(response.as_bytes()).unwrap();
            String::from_utf8(text).unwrap()
        });
        let api = ChatApi {
            openrouter: url.clone(),
            ollama: url,
        };
        (api, request)
    }

    #[tokio::test]
    async fn openrouter_shows_the_free_models_first() {
        let model = |id: &str, name: &str, price: &str, parameters: Value, output: Value| {
            json!({
                "id": id, "name": name, "pricing": { "prompt": price, "completion": price },
                "supported_parameters": parameters, "architecture": { "output_modalities": output },
            })
        };
        let schema = json!(["structured_outputs", "max_tokens"]);
        let text = json!(["text"]);
        let (api, _) = serve(
            "200 OK",
            &json!({ "data": [
                model("a/paid", "A paid", "0.000003", schema.clone(), text.clone()),
                model("b/no-schema:free", "B", "0", json!([]), text.clone()),
                model("c/music", "C", "0", schema.clone(), json!(["text", "audio"])),
                model("d/batch:batch", "D", "0.000001", schema.clone(), text.clone()),
                model("e/free:free", "E free", "0", schema.clone(), text.clone()),
                model(FREE_ROUTER, "Free models", "0", schema, text),
            ] }),
        );
        let models = api.openrouter_models().await.unwrap();
        let ids: Vec<_> = models.iter().map(|m| (m.id.as_str(), m.free)).collect();
        assert_eq!(
            ids,
            [
                (FREE_ROUTER, true),
                ("e/free:free", true),
                ("a/paid", false)
            ]
        );
    }

    #[tokio::test]
    async fn openrouter_answers_with_text_and_sql() {
        let content = "```json\n{\"answer\": \"North.\", \"sql\": \"SELECT 1\"}\n```";
        let (api, request) = serve(
            "200 OK",
            &json!({ "choices": [{ "message": { "content": content } }] }),
        );
        let reply: Reply = api
            .ask_openrouter("sk-or-1", FREE_ROUTER, &question("Which region?".into()))
            .await
            .unwrap();
        assert_eq!(reply.answer, "North.");
        assert_eq!(reply.sql.as_deref(), Some("SELECT 1"));
        let request = request.join().unwrap();
        assert!(request.starts_with("POST /chat/completions "));
        assert!(request.contains("Bearer sk-or-1"));
        assert!(request.contains("\"json_schema\"") && request.contains("Which region?"));
    }

    #[tokio::test]
    async fn a_failure_has_a_clear_message() {
        for (status, part) in [
            ("401 Unauthorized", "key is not correct"),
            ("402 Payment Required", "no credit"),
            ("429 Too Many Requests", "too many requests"),
        ] {
            let (api, _) = serve(status, &json!({ "error": { "message": "x" } }));
            let error = api
                .ask_openrouter::<Reply>("k", "m", &question("q".into()))
                .await
                .unwrap_err();
            assert_eq!(error.code(), ErrorCode::AiProviderError);
            assert!(
                error.message().contains(part),
                "{status}: {}",
                error.message()
            );
        }
        // An error in a good response has no choices.
        let (api, _) = serve("200 OK", &json!({ "error": { "code": 502 } }));
        assert!(
            api.ask_openrouter::<Reply>("k", "m", &question("q".into()))
                .await
                .is_err()
        );
        // The listener stopped, so nothing answers at this address.
        let address = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap();
        let api = ChatApi {
            ollama: format!("http://{address}"),
            ..ChatApi::default()
        };
        let error = api.ollama_models().await.unwrap_err();
        assert!(error.message().contains("cannot connect to Ollama"));
    }

    #[tokio::test]
    async fn ollama_lists_and_asks_local_models() {
        let (api, _) = serve(
            "200 OK",
            &json!({ "models": [
                { "name": "nomic-embed-text:latest", "capabilities": ["embedding"] },
                { "name": "qwen3.5:latest", "capabilities": ["completion"] },
            ] }),
        );
        let models = api.ollama_models().await.unwrap();
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].id, "qwen3.5:latest");

        let (api, request) = serve(
            "200 OK",
            &json!({ "message": { "content": "{\"answer\":\"Two rows.\",\"sql\":null}" } }),
        );
        let reply: Reply = api
            .ask_ollama("qwen3.5:latest", &question("How many rows?".into()))
            .await
            .unwrap();
        assert_eq!((reply.answer.as_str(), reply.sql), ("Two rows.", None));
        assert!(request.join().unwrap().contains("\"num_ctx\":8192"));
    }

    #[test]
    fn a_long_question_gets_a_larger_context() {
        assert_eq!(context_tokens(&question("short".into())), 8_192);
        assert_eq!(context_tokens(&question("a".repeat(60_000))), 32_768);
    }
}
