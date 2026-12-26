//! The Python Worker adapter (spec 7, 11.14).
//!
//! `uv sync` prepares the worker environment in the app data folder, one time for each start of
//! the app. Then the adapter starts the environment Python: one NDJSON line in, one line out for
//! each request. The process stays for the next request, because the import of the packages takes
//! some seconds. Two requests at the same time use two processes.

mod notebook;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use datara_domain::connection::{DatabaseReader, RemoteRead, RemoteTable, Server};
use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::model::{CheckResult, ModelSpec, PredictOptions};
use datara_domain::statistics::{EngineStatus, StatResult, StatTest, StatisticsEngine};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::{Mutex, OnceCell};

pub use notebook::PythonNotebooks;

/// The version of the NDJSON protocol between the app and the worker.
pub const PROTOCOL_VERSION: &str = "1.0";

/// The time limit of `uv sync`. The first sync downloads Python and the packages.
const SYNC_TIMEOUT: Duration = Duration::from_secs(15 * 60);

/// The time limit of one request. A model training can take some minutes.
const RUN_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// The time limit of a read of a database or of a training. The server can be slow, and a
/// comparison of many models with many columns needs more time. The user can cancel the job.
const LONG_TIMEOUT: Duration = Duration::from_secs(60 * 60);

/// The maximum size of a response. A larger response is an error.
const MAX_RESPONSE_BYTES: u64 = 16 * 1024 * 1024;

const INSTALL_MESSAGE: &str = "Install uv to use the statistics, the models and the databases. See https://docs.astral.sh/uv/ and then restart Datara.";

/// Runs the statistics tests and the models in a separate Python process.
#[derive(Debug, Clone)]
pub struct PythonWorker {
    /// The folder with `worker.py`, `pyproject.toml` and `uv.lock`.
    worker_dir: PathBuf,
    /// The folder of the Python environment. The app can write to it.
    env_dir: PathBuf,
    /// The folder of the packages that the user installed, for the optional algorithms.
    packages: Option<PathBuf>,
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
            packages: None,
            uv: Arc::default(),
            synced: Arc::default(),
            idle: Arc::default(),
        }
    }

    /// Lets the models use the packages of this folder.
    #[must_use]
    pub fn with_packages(mut self, packages: PathBuf) -> Self {
        self.packages = Some(packages);
        self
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
        python_of(&self.env_dir)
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

    /// Makes the environment ready and returns the `uv` program.
    async fn prepare(&self) -> Result<PathBuf, DomainError> {
        let (uv, _) = self
            .uv()
            .await
            .ok_or_else(|| unavailable(INSTALL_MESSAGE))?;
        self.synced.get_or_try_init(|| self.sync(uv)).await?;
        Ok(uv.clone())
    }

    /// Starts a script of the worker folder.
    async fn launch(&self, script: &str, arguments: &[&Path]) -> Result<Process, DomainError> {
        self.prepare().await?;
        self.launch_with(&self.python(), script, arguments)
    }

    /// Like [`Self::launch`], with the Python of another environment.
    fn launch_with(
        &self,
        python: &Path,
        script: &str,
        arguments: &[&Path],
    ) -> Result<Process, DomainError> {
        let mut command = Command::new(python);
        quiet(&mut command)
            // `-I` ignores the user environment variables and the user site folder.
            .arg("-I")
            .arg(self.worker_dir.join(script))
            .args(arguments)
            .current_dir(&self.worker_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            // A dropped future (cancel or time limit) stops the process.
            .kill_on_drop(true);
        let mut child = command
            .spawn()
            .map_err(|e| unavailable("Python did not start.").with_detail(e.to_string()))?;
        let stdin = child.stdin.take().ok_or_else(internal)?;
        let stdout = BufReader::new(child.stdout.take().ok_or_else(internal)?);
        let mut log = BufReader::new(child.stderr.take().ok_or_else(internal)?).lines();
        // A full stderr pipe stops the worker, so a task reads it until the process ends.
        tokio::spawn(async move {
            while let Ok(Some(line)) = log.next_line().await {
                tracing::warn!(log = %line.trim(), "a Python process wrote to stderr");
            }
        });
        Ok(Process {
            child,
            stdin,
            stdout,
        })
    }

    /// Sends one request to the process that waits, or to a new one, and reads its response.
    async fn call<T: DeserializeOwned>(
        &self,
        operation: &str,
        data: &Path,
        parameters: serde_json::Value,
    ) -> Result<T, DomainError> {
        let long = ["databases.read", "models.train", "models.predict"];
        let limit = if long.contains(&operation) {
            LONG_TIMEOUT
        } else {
            RUN_TIMEOUT
        };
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
            && let Some(line) = self.answer(process, &request, limit).await?
        {
            return parse_response(&line);
        }
        let packages: Vec<&Path> = self.packages.iter().map(PathBuf::as_path).collect();
        let process = self.launch("worker.py", &packages).await?;
        match self.answer(process, &request, limit).await? {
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
        limit: Duration,
    ) -> Result<Option<String>, DomainError> {
        let work = async {
            process.stdin.write_all(request.as_bytes()).await?;
            process.stdin.flush().await?;
            let mut line = String::new();
            let mut limited = (&mut process.stdout).take(MAX_RESPONSE_BYTES);
            limited.read_line(&mut line).await?;
            Ok::<_, std::io::Error>(line)
        };
        let line = tokio::time::timeout(limit, work).await.map_err(|_| {
            DomainError::new(
                ErrorCode::ValidationFailed,
                format!(
                    "The work took more than {} minutes. Use fewer rows.",
                    limit.as_secs() / 60
                ),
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

    async fn check(&self, data: &Path, model: &Path) -> Result<CheckResult, DomainError> {
        self.call(
            "models.check",
            data,
            serde_json::json!({ "model_path": model }),
        )
        .await
    }

    async fn predict(
        &self,
        data: &Path,
        model: &Path,
        output: &Path,
        options: PredictOptions,
    ) -> Result<(), DomainError> {
        let parameters = serde_json::json!({ "model_path": model, "output_path": output, "threshold": options.threshold, "out_of_fold": options.out_of_fold });
        self.call::<StatResult>("models.predict", data, parameters)
            .await
            .map(|_| ())
    }
}

/// The folder for the parts of a read. A drop removes it, also after a cancel.
struct Parts(PathBuf);

impl Drop for Parts {
    fn drop(&mut self) {
        let folder = std::mem::take(&mut self.0);
        // Windows refuses to delete a file while the stopped process still closes it.
        std::thread::spawn(move || {
            for _ in 0..50 {
                if std::fs::remove_dir_all(&folder).is_ok() || !folder.exists() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            tracing::warn!("the parts of a database read could not be removed");
        });
    }
}

/// The parameters of a request to a server. The password goes to the worker through `stdin` only.
fn server_parameters(
    server: &Server,
    password: Option<&str>,
    folder: &Path,
) -> Result<serde_json::Value, DomainError> {
    let mut connection =
        serde_json::to_value(server).map_err(|e| internal().with_detail(e.to_string()))?;
    connection["password"] = serde_json::json!(password);
    Ok(serde_json::json!({ "connection": connection, "folder": folder }))
}

fn temporary_folder() -> Parts {
    Parts(std::env::temp_dir().join(format!("datara-{}", uuid_like())))
}

impl DatabaseReader for PythonWorker {
    async fn test(&self, server: &Server, password: Option<&str>) -> Result<String, DomainError> {
        #[derive(Deserialize)]
        struct Found {
            version: String,
        }
        let folder = temporary_folder();
        let parameters = server_parameters(server, password, &folder.0)?;
        let found: Found = self
            .call("databases.test", Path::new(""), parameters)
            .await?;
        Ok(found.version)
    }

    async fn tables(
        &self,
        server: &Server,
        password: Option<&str>,
    ) -> Result<Vec<RemoteTable>, DomainError> {
        #[derive(Deserialize)]
        struct Found {
            tables: Vec<RemoteTable>,
        }
        let folder = temporary_folder();
        let parameters = server_parameters(server, password, &folder.0)?;
        let found: Found = self
            .call("databases.tables", Path::new(""), parameters)
            .await?;
        Ok(found.tables)
    }

    async fn read(
        &self,
        server: &Server,
        password: Option<&str>,
        read: RemoteRead<'_>,
    ) -> Result<(), DomainError> {
        // The parts are next to the result: the disk with the projects has the space for the data.
        let folder = Parts(read.output.with_extension("parts"));
        let mut parameters = server_parameters(server, password, &folder.0)?;
        parameters["query"] = serde_json::json!(read.query);
        parameters["limit"] = serde_json::json!(read.limit);
        parameters["sync"] = serde_json::json!(read.sync);
        parameters["output_path"] = serde_json::json!(read.output);
        let previous = read.previous.unwrap_or(Path::new(""));
        self.call::<serde_json::Value>("databases.read", previous, parameters)
            .await
            .map(|_| ())
    }
}

#[derive(Debug, Deserialize)]
#[serde(bound = "T: DeserializeOwned")]
struct Response<T> {
    protocol_version: String,
    status: String,
    #[serde(default)]
    result: Option<T>,
    #[serde(default)]
    error: Option<WorkerError>,
}

#[derive(Debug, Deserialize)]
struct WorkerError {
    code: String,
    message: String,
}

/// Reads the response line. A user error of the worker keeps its message.
fn parse_response<T: DeserializeOwned>(line: &str) -> Result<T, DomainError> {
    let response: Response<T> = serde_json::from_str(line.trim())
        .map_err(|e| internal().with_detail(format!("bad response: {e}")))?;
    if response.protocol_version != PROTOCOL_VERSION {
        return Err(internal().with_detail("the worker uses another protocol version"));
    }
    match (response.status.as_str(), response.result, response.error) {
        ("completed", Some(result), _) => Ok(result),
        ("failed", _, Some(error)) if error.code == "VALIDATION_FAILED" => {
            Err(DomainError::new(ErrorCode::ValidationFailed, error.message))
        }
        ("failed", _, Some(error)) if error.code == "SOURCE_UNAVAILABLE" => Err(DomainError::new(
            ErrorCode::SourceUnavailable,
            error.message,
        )),
        (_, _, error) => Err(internal().with_detail(format!(
            "the worker failed: {}",
            error.map(|e| e.message).unwrap_or_default()
        ))),
    }
}

/// The Python program of an environment.
fn python_of(environment: &Path) -> PathBuf {
    if cfg!(windows) {
        environment.join("Scripts").join("python.exe")
    } else {
        environment.join("bin").join("python")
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
    use datara_domain::connection::{DatabaseKind, Security};
    use datara_domain::statistics::Comparison;

    use super::*;

    #[test]
    fn responses_map_to_results_and_errors() {
        let ok = r#"{"protocol_version":"1.0","request_id":"1","status":"completed","result":{"metrics":[{"name":"p-value","value":null}],"table":null,"conclusion":"c"}}"#;
        assert_eq!(
            parse_response::<StatResult>(ok).unwrap().metrics[0].value,
            None
        );
        let user = r#"{"protocol_version":"1.0","request_id":"1","status":"failed","error":{"code":"VALIDATION_FAILED","message":"Each group needs 2 or more values."}}"#;
        let err = parse_response::<StatResult>(user).unwrap_err();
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
                parse_response::<StatResult>(bad).unwrap_err().code(),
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
        let test = StatTest::Compare {
            column: "value".into(),
            group: "group".into(),
            method: Comparison::Auto,
        };
        let result = worker.run(&data, &test).await.unwrap();
        let p = result.metrics.iter().find(|m| m.name == "p-value").unwrap();
        assert!(p.value.unwrap() < 0.05);
        let study = result.study.unwrap();
        assert!(
            study.effect.unwrap().high.unwrap() < 0.0,
            "a is less than b"
        );

        let first = worker.idle.lock().await.as_ref().and_then(|p| p.child.id());
        assert!(first.is_some(), "the process waits for the next request");
        let bad = StatTest::Compare {
            column: "group".into(),
            group: "value".into(),
            method: Comparison::Auto,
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

        // No server answers on port 1. The message of the driver goes to the user.
        let server = Server {
            kind: DatabaseKind::Postgres,
            host: "127.0.0.1".into(),
            port: Some(1),
            database: "shop".into(),
            user: "ana".into(),
            security: Security::Off,
        };
        let err = DatabaseReader::test(&worker, &server, Some("test-1"))
            .await
            .unwrap_err();
        assert_eq!(err.code(), ErrorCode::SourceUnavailable);
        assert!(
            err.message().starts_with("PostgreSQL: "),
            "{}",
            err.message()
        );
        let output = temp.path().join("out.parquet");
        let read = RemoteRead {
            query: "DELETE FROM orders",
            limit: None,
            sync: None,
            previous: None,
            output: &output,
        };
        let err = worker.read(&server, None, read).await.unwrap_err();
        assert!(err.message().contains("only reads"), "{}", err.message());
    }
}
