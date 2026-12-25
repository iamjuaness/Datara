//! The Python Worker adapter (spec 7, 11.14).
//!
//! `uv sync` prepares the worker environment in the app data folder. Then the adapter
//! starts the environment Python for one request: one NDJSON line in, one line out.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::model::ModelSpec;
use datara_domain::statistics::{EngineStatus, StatResult, StatTest, StatisticsEngine};
use serde::Deserialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

/// The version of the NDJSON protocol between the app and the worker.
pub const PROTOCOL_VERSION: &str = "1.0";

/// The time limit of `uv sync`. The first sync downloads Python and the packages.
const SYNC_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// The time limit of one request. A model training can take some minutes.
const RUN_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// The maximum size of a response. A larger response is an error.
const MAX_RESPONSE_BYTES: u64 = 16 * 1024 * 1024;

const INSTALL_MESSAGE: &str = "Install uv to use the statistics tests. See https://docs.astral.sh/uv/ and then restart Datara.";

/// Runs the statistics tests in a separate Python process.
#[derive(Debug, Clone)]
pub struct PythonWorker {
    /// The folder with `worker.py`, `pyproject.toml` and `uv.lock`.
    worker_dir: PathBuf,
    /// The folder of the Python environment. The app can write to it.
    env_dir: PathBuf,
}

impl PythonWorker {
    #[must_use]
    pub fn new(worker_dir: PathBuf, env_dir: PathBuf) -> Self {
        Self {
            worker_dir,
            env_dir,
        }
    }

    /// Finds the `uv` of the Datara installer, then in the `PATH` and in the folders of the uv installer.
    async fn uv(&self) -> Option<(PathBuf, String)> {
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

    /// Prepares the environment, then sends one request to a new worker process and reads its response.
    async fn call(
        &self,
        operation: &str,
        data: &Path,
        parameters: serde_json::Value,
    ) -> Result<StatResult, DomainError> {
        let (uv, _) = self
            .uv()
            .await
            .ok_or_else(|| unavailable(INSTALL_MESSAGE))?;
        self.sync(&uv).await?;
        let request = serde_json::json!({
            "protocol_version": PROTOCOL_VERSION,
            "request_id": uuid_like(),
            "operation": operation,
            "input": { "dataset_path": data },
            "parameters": parameters,
        });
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
        let mut stdin = child.stdin.take().ok_or_else(internal)?;
        let stdout = child.stdout.take().ok_or_else(internal)?;
        let mut stderr = child.stderr.take().ok_or_else(internal)?;

        let work = async {
            stdin
                .write_all(format!("{request}\n").as_bytes())
                .await
                .map_err(|e| internal().with_detail(e.to_string()))?;
            drop(stdin);
            // Read both pipes at the same time, so a full stderr pipe cannot block the worker.
            let mut line = String::new();
            let mut log = String::new();
            let mut limited = stdout.take(MAX_RESPONSE_BYTES);
            let (read, _) = tokio::join!(
                limited.read_to_string(&mut line),
                stderr.read_to_string(&mut log)
            );
            read.map_err(|e| internal().with_detail(e.to_string()))?;
            let status = child
                .wait()
                .await
                .map_err(|e| internal().with_detail(e.to_string()))?;
            Ok::<_, DomainError>((line, log, status))
        };
        let (line, log, status) =
            tokio::time::timeout(RUN_TIMEOUT, work)
                .await
                .map_err(|_| {
                    DomainError::new(
                        ErrorCode::ValidationFailed,
                        "The work took more than 10 minutes. Use fewer rows.",
                    )
                })??;
        if !log.trim().is_empty() {
            tracing::warn!(log = %log.trim(), "the statistics worker wrote to stderr");
        }
        parse_response(&line).map_err(|err| {
            if err.code() == ErrorCode::InternalError {
                err.with_detail(format!("status {status}, stderr: {}", log.trim()))
            } else {
                err
            }
        })
    }
}

impl StatisticsEngine for PythonWorker {
    async fn status(&self) -> EngineStatus {
        match self.uv().await {
            Some((_, version)) => EngineStatus {
                available: true,
                version: Some(version),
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

        let bad = StatTest::TTest {
            column: "group".into(),
            group: "value".into(),
        };
        let err = worker.run(&data, &bad).await.unwrap_err();
        assert_eq!(err.code(), ErrorCode::ValidationFailed);
    }
}
