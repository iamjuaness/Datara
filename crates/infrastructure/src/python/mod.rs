//! The Python Worker adapter (spec 7, 11.14).
//!
//! `uv sync` prepares the worker environment in the app data folder, one time for each start of
//! the app. Then the adapter starts the environment Python: one NDJSON line in, one line out for
//! each request. The process stays for the next request, because the import of the packages takes
//! some seconds. Two requests at the same time use two processes.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::model::ModelSpec;
use datara_domain::statistics::{EngineStatus, StatResult, StatTest, StatisticsEngine};
use serde::Deserialize;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::{Mutex, OnceCell};

/// The version of the NDJSON protocol between the app and the worker.
pub const PROTOCOL_VERSION: &str = "1.0";

/// The time limit of `uv sync`. The first sync downloads Python and the packages.
const SYNC_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// The time limit of one request. A model training can take some minutes.
const RUN_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// The maximum size of a response. A larger response is an error.
const MAX_RESPONSE_BYTES: u64 = 16 * 1024 * 1024;

const INSTALL_MESSAGE: &str = "Install uv to use the statistics tests. See https://docs.astral.sh/uv/ and then restart Datara.";

/// Runs the statistics tests and the models in a separate Python process.
#[derive(Debug, Clone)]
pub struct PythonWorker {
    /// The folder with `worker.py`, `pyproject.toml` and `uv.lock`.
    worker_dir: PathBuf,
    /// The folder of the Python environment. The app can write to it.
    env_dir: PathBuf,
    /// The `uv` program and its version, after the first check that finds it.
    uv: Arc<OnceCell<(PathBuf, String)>>,
    /// Set after the environment agrees with `uv.lock`.
    synced: Arc<OnceCell<()>>,
    /// The process that waits for a request.
    idle: Arc<Mutex<Option<Process>>>,
}

/// A worker process. A drop stops it, so a cancelled request leaves no process.
#[derive(Debug)]
struct Process {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl PythonWorker {
    #[must_use]
    pub fn new(worker_dir: PathBuf, env_dir: PathBuf) -> Self {
        Self {
            worker_dir,
            env_dir,
            uv: Arc::default(),
            synced: Arc::default(),
            idle: Arc::default(),
        }
    }

    /// The `uv` program. A user can install it while the app runs, so only a success stays.
    async fn uv(&self) -> Option<&(PathBuf, String)> {
        let found = async { self.find_uv().await.ok_or(()) };
        self.uv.get_or_try_init(|| found).await.ok()
    }

    /// Finds the `uv` of the Datara installer, then in the `PATH` and in the folders of the uv installer.
    async fn find_uv(&self) -> Option<(PathBuf, String)> {
        let name = if cfg!(windows) { "uv.exe" } else { "uv" };
        let home = std::env::home_dir();
        let candidates = [self.worker_dir.join(name), PathBuf::from("uv")]
            .into_iter()
            .chain(
                home.into_iter()
                    .flat_map(|h| [h.join(".local").join("bin"), h.join(".cargo").join("bin")])
                    .map(|dir| dir.join(name)),
            );
        for candidate in candidates {
            let output = tokio::time::timeout(
                Duration::from_secs(10),
                quiet(&mut Command::new(&candidate))
                    .arg("--version")
                    .output(),
            )
            .await;
            if let Ok(Ok(output)) = output
                && output.status.success()
            {
                let version = String::from_utf8_lossy(&output.stdout).trim().to_owned();
                return Some((candidate, version));
            }
        }
        None
    }

    fn python(&self) -> PathBuf {
        if cfg!(windows) {
            self.env_dir.join("Scripts").join("python.exe")
        } else {
            self.env_dir.join("bin").join("python")
        }
    }

    /// Makes the environment match `uv.lock`. A current environment takes less than a second.
    async fn sync(&self, uv: &Path) -> Result<(), DomainError> {
        let mut command = Command::new(uv);
        quiet(&mut command)
            .args(["sync", "--frozen", "--no-dev", "--project"])
            .arg(&self.worker_dir)
            .env("UV_PROJECT_ENVIRONMENT", &self.env_dir)
            .kill_on_drop(true)
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        let output = tokio::time::timeout(SYNC_TIMEOUT, command.output())
            .await
            .map_err(|_| unavailable("The Python environment took too long to prepare."))?
            .map_err(|e| unavailable("uv did not start.").with_detail(e.to_string()))?;
        if !output.status.success() {
            return Err(unavailable("The Python environment could not be prepared.")
                .with_detail(String::from_utf8_lossy(&output.stderr).into_owned()));
        }
        Ok(())
    }

    async fn start(&self) -> Result<Process, DomainError> {
        let (uv, _) = self
            .uv()
            .await
            .ok_or_else(|| unavailable(INSTALL_MESSAGE))?;
        self.synced.get_or_try_init(|| self.sync(uv)).await?;
        let mut command = Command::new(self.python());
        quiet(&mut command)
            // `-I` ignores the user environment variables and the user site folder.
            .arg("-I")
            .arg(self.worker_dir.join("worker.py"))
            .current_dir(&self.worker_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            // A dropped future (cancel or time limit) stops the process.
            .kill_on_drop(true);
        let mut child = command.spawn().map_err(|e| {
            unavailable("The statistics worker did not start.").with_detail(e.to_string())
        })?;
        let stdin = child.stdin.take().ok_or_else(internal)?;
        let stdout = BufReader::new(child.stdout.take().ok_or_else(internal)?);
        let mut log = BufReader::new(child.stderr.take().ok_or_else(internal)?).lines();
        // A full stderr pipe stops the worker, so a task reads it until the process ends.
        tokio::spawn(async move {
            while let Ok(Some(line)) = log.next_line().await {
                tracing::warn!(log = %line.trim(), "the statistics worker wrote to stderr");
            }
        });
        Ok(Process {
            child,
            stdin,
            stdout,
        })
    }

    /// Sends one request to the process that waits, or to a new one, and reads its response.
    async fn call(
        &self,
        operation: &str,
        data: &Path,
        parameters: serde_json::Value,
    ) -> Result<StatResult, DomainError> {
        let request = serde_json::json!({
            "protocol_version": PROTOCOL_VERSION,
            "request_id": uuid_like(),
            "operation": operation,
            "input": { "dataset_path": data },
            "parameters": parameters,
        });
        let request = format!("{request}\n");
        // The process that waits stops after some minutes. If it stops now, a new one does the work.
        let waiting = self.idle.lock().await.take();
        if let Some(process) = waiting
            && let Some(line) = self.answer(process, &request).await?
        {
            return parse_response(&line);
        }
        let process = self.start().await?;
        match self.answer(process, &request).await? {
            Some(line) => parse_response(&line),
            None => Err(internal().with_detail("the worker stopped without a response")),
        }
    }

    /// Reads the response of a process and keeps the process for the next request. `None` if the
    /// process stopped.
    async fn answer(
        &self,
        mut process: Process,
        request: &str,
    ) -> Result<Option<String>, DomainError> {
        let work = async {
            process.stdin.write_all(request.as_bytes()).await?;
            process.stdin.flush().await?;
            let mut line = String::new();
            let mut limited = (&mut process.stdout).take(MAX_RESPONSE_BYTES);
            limited.read_line(&mut line).await?;
            Ok::<_, std::io::Error>(line)
        };
        let line = tokio::time::timeout(RUN_TIMEOUT, work).await.map_err(|_| {
            DomainError::new(
                ErrorCode::ValidationFailed,
                "The work took more than 10 minutes. Use fewer rows.",
            )
        })?;
        match line {
            // A line without its end is not complete, and the next request would read the rest.
            Ok(line) if line.ends_with('\n') => {
                *self.idle.lock().await = Some(process);
                Ok(Some(line))
            }
            result => {
                let status = process.child.try_wait().ok().flatten();
                tracing::warn!(?status, error = ?result.err(), "the statistics worker stopped");
                Ok(None)
            }
        }
    }
}

impl StatisticsEngine for PythonWorker {
    async fn status(&self) -> EngineStatus {
        match self.uv().await {
            Some((_, version)) => EngineStatus {
                available: true,
                version: Some(version.clone()),
                message: None,
            },
            None => EngineStatus {
                available: false,
                version: None,
                message: Some(INSTALL_MESSAGE.to_owned()),
            },
        }
    }

    async fn run(&self, data: &Path, test: &StatTest) -> Result<StatResult, DomainError> {
        let parameters =
            serde_json::to_value(test).map_err(|e| internal().with_detail(e.to_string()))?;
        self.call("statistics.test", data, parameters).await
    }

    async fn train(
        &self,
        data: &Path,
        spec: &ModelSpec,
        model: &Path,
    ) -> Result<StatResult, DomainError> {
        let mut parameters =
            serde_json::to_value(spec).map_err(|e| internal().with_detail(e.to_string()))?;
        parameters["model_path"] = serde_json::json!(model);
        self.call("models.train", data, parameters).await
    }

    async fn predict_one(
        &self,
        model: &Path,
        values: &BTreeMap<String, String>,
    ) -> Result<StatResult, DomainError> {
        let parameters = serde_json::json!({ "model_path": model, "values": values });
        self.call("models.predict_one", Path::new(""), parameters)
            .await
    }

    async fn predict(&self, data: &Path, model: &Path, output: &Path) -> Result<(), DomainError> {
        let parameters = serde_json::json!({ "model_path": model, "output_path": output });
        self.call("models.predict", data, parameters)
            .await
            .map(|_| ())
    }
}

#[derive(Debug, Deserialize)]
struct Response {
    protocol_version: String,
    status: String,
    #[serde(default)]
    result: Option<StatResult>,
    #[serde(default)]
    error: Option<WorkerError>,
}

#[derive(Debug, Deserialize)]
struct WorkerError {
    code: String,
    message: String,
}

/// Reads the response line. A user error of the worker keeps its message.
fn parse_response(line: &str) -> Result<StatResult, DomainError> {
    let response: Response = serde_json::from_str(line.trim())
        .map_err(|e| internal().with_detail(format!("bad response: {e}")))?;
    if response.protocol_version != PROTOCOL_VERSION {
        return Err(internal().with_detail("the worker uses another protocol version"));
    }
    match (response.status.as_str(), response.result, response.error) {
        ("completed", Some(result), _) => Ok(result),
        ("failed", _, Some(error)) if error.code == "VALIDATION_FAILED" => {
            Err(DomainError::new(ErrorCode::ValidationFailed, error.message))
        }
        (_, _, error) => Err(internal().with_detail(format!(
            "the worker failed: {}",
            error.map(|e| e.message).unwrap_or_default()
        ))),
    }
}

/// Hides the console window of a child process on Windows.
fn quiet(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// A request id for the log. The worker returns it without a change.
fn uuid_like() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    format!("{nanos:x}")
}

fn unavailable(message: &str) -> DomainError {
    DomainError::new(ErrorCode::WorkerUnavailable, message)
}

fn internal() -> DomainError {
    DomainError::new(ErrorCode::InternalError, "The statistics worker failed.")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn responses_map_to_results_and_errors() {
        let ok = r#"{"protocol_version":"1.0","request_id":"1","status":"completed","result":{"metrics":[{"name":"p-value","value":null}],"table":null,"conclusion":"c"}}"#;
        assert_eq!(parse_response(ok).unwrap().metrics[0].value, None);
        let user = r#"{"protocol_version":"1.0","request_id":"1","status":"failed","error":{"code":"VALIDATION_FAILED","message":"Each group needs 2 or more values."}}"#;
        let err = parse_response(user).unwrap_err();
        assert_eq!(
            (err.code(), err.message()),
            (
                ErrorCode::ValidationFailed,
                "Each group needs 2 or more values."
            )
        );
        for bad in [
            "",
            "not json",
            r#"{"protocol_version":"2.0","status":"completed","result":{"metrics":[],"conclusion":""}}"#,
            r#"{"protocol_version":"1.0","status":"failed","error":{"code":"INTERNAL_ERROR","message":"x"}}"#,
        ] {
            assert_eq!(
                parse_response(bad).unwrap_err().code(),
                ErrorCode::InternalError,
                "{bad}"
            );
        }
    }

    /// Runs the real worker when `uv` is installed. CI installs `uv`.
    #[tokio::test(flavor = "multi_thread")]
    async fn the_worker_runs_a_test_on_a_parquet_file() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../runtimes/python/worker");
        let temp = tempfile::tempdir().unwrap();
        let worker = PythonWorker::new(root, temp.path().join("env"));
        if !worker.status().await.available {
            eprintln!("skipped: uv is not installed");
            return;
        }
        let data = temp.path().join("data.parquet");
        let mut frame = polars::df!(
            "value" => [1.0, 2.0, 3.0, 4.0, 11.0, 12.0, 13.0, 14.0],
            "group" => ["a", "a", "a", "a", "b", "b", "b", "b"],
        )
        .unwrap();
        polars::prelude::ParquetWriter::new(std::fs::File::create(&data).unwrap())
            .finish(&mut frame)
            .unwrap();
        let test = StatTest::TTest {
            column: "value".into(),
            group: "group".into(),
        };
        let result = worker.run(&data, &test).await.unwrap();
        let p = result.metrics.iter().find(|m| m.name == "p-value").unwrap();
        assert!(p.value.unwrap() < 0.05);

        let first = worker.idle.lock().await.as_ref().and_then(|p| p.child.id());
        assert!(first.is_some(), "the process waits for the next request");
        let bad = StatTest::TTest {
            column: "group".into(),
            group: "value".into(),
        };
        let err = worker.run(&data, &bad).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
        let second = worker.idle.lock().await.as_ref().and_then(|p| p.child.id());
        assert_eq!(first, second, "one process answers the two requests");

        // The process can stop while it waits. The next request starts a new one.
        if let Some(process) = worker.idle.lock().await.as_mut() {
            process.child.kill().await.unwrap();
        }
        assert!(worker.run(&data, &test).await.is_ok());
    }
}
