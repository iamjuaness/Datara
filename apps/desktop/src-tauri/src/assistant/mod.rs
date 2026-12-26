//! Lets an assistant, for example Claude, work in Datara (stage 27).
//!
//! The assistant starts `datara-desktop.exe mcp`. That process ([`mcp`]) speaks the Model Context
//! Protocol, and sends each call of a tool to the open window through a named pipe. The window runs
//! the call with the same commands as the user.

pub mod mcp;
mod tools;

use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use datara_shared::ids::{ProjectId, TraceId};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};

use tools::Tool;

/// The maximum number of actions in the list.
const MAX_ACTIONS: usize = 100;

/// The maximum number of bytes of a call.
const MAX_CALL_BYTES: u64 = 10 * 1024 * 1024;

const OFF: &str = "The user does not let an assistant use Datara. Ask the user to turn on \
    \"Let an assistant use Datara\" on the start page of Datara.";

/// The file that the window and the process of the assistant share.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
struct Settings {
    enabled: bool,
    /// The assistant can also run Python code.
    python: bool,
    /// The name of the pipe. Each start of the app makes another one. Only this user can read the
    /// file, so another user cannot make a pipe with the same name first.
    pipe: String,
}

/// The settings file in the data folder of the app.
fn settings_file(data_dir: &Path) -> PathBuf {
    data_dir.join("app").join("assistant.json")
}

fn read_settings(file: &Path) -> Settings {
    fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// Something that the assistant did, for the list that the user sees.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Action {
    pub time: String,
    /// The project of the call, with its name at that time.
    pub project_id: Option<ProjectId>,
    pub project: Option<String>,
    pub text: String,
    /// The query, the code or the path of the call.
    pub detail: Option<String>,
    pub error: Option<String>,
}

/// What the start page shows.
#[derive(Debug, Clone, Serialize)]
pub struct AssistantDto {
    pub enabled: bool,
    pub python: bool,
    /// The program that the assistant must start.
    pub program: String,
    /// The newest action is first. The list starts empty with each start of the app.
    pub actions: VecDeque<Action>,
}

/// The state of the assistant in the app.
pub struct Assistant {
    file: PathBuf,
    settings: Mutex<Settings>,
    actions: Mutex<VecDeque<Action>>,
}

impl Assistant {
    /// Reads the options of the user and gives the pipe a new name.
    ///
    /// shortcut: with two open windows of Datara, the assistant works with the last one. Permit only
    /// one window if this becomes a problem.
    pub fn new(data_dir: &Path) -> Self {
        let file = settings_file(data_dir);
        let settings = Settings {
            pipe: format!(r"\\.\pipe\datara-{}", TraceId::new()),
            ..read_settings(&file)
        };
        let assistant = Self {
            file,
            settings: Mutex::new(settings),
            actions: Mutex::default(),
        };
        if let Err(err) = assistant.save() {
            tracing::warn!(%err, "the settings of the assistant could not be saved");
        }
        assistant
    }

    fn settings(&self) -> Settings {
        self.settings
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    fn save(&self) -> std::io::Result<()> {
        if let Some(folder) = self.file.parent() {
            fs::create_dir_all(folder)?;
        }
        fs::write(&self.file, serde_json::to_vec(&self.settings())?)
    }

    /// Changes the options of the user.
    pub fn set(&self, enabled: bool, python: bool) -> std::io::Result<()> {
        {
            let mut settings = self.settings.lock().unwrap_or_else(PoisonError::into_inner);
            settings.enabled = enabled;
            settings.python = python;
        }
        self.save()
    }

    pub fn dto(&self) -> AssistantDto {
        let settings = self.settings();
        AssistantDto {
            enabled: settings.enabled,
            python: settings.python,
            program: std::env::current_exe()
                .map(|p| p.display().to_string())
                .unwrap_or_default(),
            actions: self
                .actions
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .clone(),
        }
    }

    fn record(&self, action: Action) {
        let mut actions = self.actions.lock().unwrap_or_else(PoisonError::into_inner);
        actions.push_front(action);
        actions.truncate(MAX_ACTIONS);
    }
}

/// A part of an answer, in the form that MCP uses.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Content {
    Text {
        text: String,
    },
    Image {
        data: String,
        #[serde(rename = "mimeType")]
        mime_type: String,
    },
}

/// The answer to a call of a tool.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub content: Vec<Content>,
    pub is_error: bool,
}

impl Answer {
    fn error(text: impl Into<String>) -> Self {
        Self {
            content: vec![Content::Text { text: text.into() }],
            is_error: true,
        }
    }
}

impl From<Value> for Answer {
    fn from(value: Value) -> Self {
        Self {
            content: vec![Content::Text {
                text: value.to_string(),
            }],
            is_error: false,
        }
    }
}

/// Answers the calls of the assistant while the app is open.
pub async fn serve<R: Runtime>(app: AppHandle<R>) -> std::io::Result<()> {
    let name = app.state::<Assistant>().settings().pipe;
    // The standard security of a pipe lets other users read, but not write, so they cannot make a
    // call. Tokio refuses the clients of other computers.
    let mut server = ServerOptions::new()
        .first_pipe_instance(true)
        .create(&name)?;
    loop {
        let connected = server.connect().await;
        let client = std::mem::replace(&mut server, ServerOptions::new().create(&name)?);
        if connected.is_ok() {
            tauri::async_runtime::spawn(answer(app.clone(), client));
        }
    }
}

/// Reads one call of a client, runs it and writes the answer.
async fn answer<R: Runtime>(app: AppHandle<R>, client: NamedPipeServer) {
    let mut client = BufReader::new(client);
    let mut line = String::new();
    let mut limited = (&mut client).take(MAX_CALL_BYTES);
    if !matches!(limited.read_line(&mut line).await, Ok(1..)) {
        return;
    }
    let answer = call(&app, &line).await;
    let mut text = serde_json::to_vec(&answer).unwrap_or_default();
    text.push(b'\n');
    if client.write_all(&text).await.is_ok() {
        // The client closes the pipe after it reads the answer. Without this wait, Windows could
        // remove the answer.
        let _ = client.read_u8().await;
    }
}

/// Checks the options of the user, runs a tool and adds it to the list of actions.
async fn call<R: Runtime>(app: &AppHandle<R>, line: &str) -> Answer {
    let assistant = app.state::<Assistant>();
    let settings = assistant.settings();
    if !settings.enabled {
        return Answer::error(OFF);
    }
    let tool = match serde_json::from_str::<Tool>(line) {
        Ok(tool) => tool,
        Err(err) => return Answer::error(format!("The arguments are not correct: {err}.")),
    };
    let mut action = Action {
        time: jiff::Timestamp::now().to_string(),
        project_id: None,
        project: None,
        text: String::new(),
        detail: tool.detail(),
        error: None,
    };
    let answer = match tools::run(app, tool, settings.python, &mut action).await {
        Ok(answer) => answer,
        Err(err) => {
            action.error = Some(err.message.clone());
            Answer::error(err.message)
        }
    };
    assistant.record(action.clone());
    if let Err(err) = app.emit("assistant:action", action) {
        tracing::warn!(%err, "an event could not be sent");
    }
    answer
}
