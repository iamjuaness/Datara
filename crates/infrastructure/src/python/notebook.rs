//! The Python processes of the notebooks. Each project has its own process, and the variables stay
//! between two cells. The process has the environment of the worker and its own script.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::notebook::{
    CellOutput, CellResult, CellWork, NotebookEngine, NotebookState, OnOutput, Variable,
};
use datara_shared::ids::ProjectId;
use serde::Deserialize;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::Mutex;

use super::{
    MAX_RESPONSE_BYTES, Process, PythonWorker, SYNC_TIMEOUT, internal, quiet, unavailable,
};

const STOPPED: &str =
    "Python stopped, and the variables are lost. Run the cells again from the first one.";

/// Runs the cells of the notebooks.
#[derive(Debug, Clone)]
pub struct PythonNotebooks {
    worker: PythonWorker,
    /// The folder with the packages that the user installed.
    packages: PathBuf,
    kernels: Arc<Mutex<HashMap<ProjectId, Arc<Kernel>>>>,
    /// Two cells must not start two processes for one project.
    starting: Arc<Mutex<()>>,
}

/// The process of one project. A drop stops it.
#[derive(Debug)]
struct Kernel {
    child: Mutex<Child>,
    /// Its own lock, because a stop goes to the process while a cell runs.
    stdin: Mutex<ChildStdin>,
    /// The cell that runs has this lock.
    stdout: Mutex<BufReader<ChildStdout>>,
    variables: std::sync::Mutex<Vec<Variable>>,
    requests: AtomicU64,
}

/// One line of the process.
#[derive(Deserialize)]
struct Line {
    id: String,
    output: Option<CellOutput>,
    done: Option<CellResult>,
}

impl Kernel {
    async fn write(&self, request: &serde_json::Value) -> std::io::Result<()> {
        let mut stdin = self.stdin.lock().await;
        stdin.write_all(format!("{request}\n").as_bytes()).await?;
        stdin.flush().await
    }

    /// `None` if the process stopped.
    async fn run(
        &self,
        mut request: serde_json::Value,
        on_output: OnOutput<'_>,
    ) -> Option<CellResult> {
        let mut stdout = self.stdout.lock().await;
        let id = self.requests.fetch_add(1, Ordering::Relaxed).to_string();
        request["id"] = id.clone().into();
        self.write(&request).await.ok()?;
        loop {
            let mut text = String::new();
            let mut limited = (&mut *stdout).take(MAX_RESPONSE_BYTES);
            limited.read_line(&mut text).await.ok()?;
            let line: Line = serde_json::from_str(&text).ok()?;
            // A cell that the app left can still have outputs.
            if line.id != id {
                continue;
            }
            if let Some(output) = line.output {
                on_output(output);
            }
            if let Some(done) = line.done {
                if let Ok(mut variables) = self.variables.lock() {
                    variables.clone_from(&done.variables);
                }
                return Some(done);
            }
        }
    }
}

impl PythonNotebooks {
    #[must_use]
    pub fn new(worker: PythonWorker, packages: PathBuf) -> Self {
        Self {
            worker,
            packages,
            kernels: Arc::default(),
            starting: Arc::default(),
        }
    }

    async fn kernel(
        &self,
        project_id: ProjectId,
        folder: &Path,
    ) -> Result<Arc<Kernel>, DomainError> {
        let _guard = self.starting.lock().await;
        if let Some(kernel) = self.kernels.lock().await.get(&project_id) {
            return Ok(kernel.clone());
        }
        let Process {
            child,
            stdin,
            stdout,
        } = self
            .worker
            .launch("notebook.py", &[folder, &self.packages])
            .await?;
        let kernel = Arc::new(Kernel {
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            stdout: Mutex::new(stdout),
            variables: std::sync::Mutex::default(),
            requests: AtomicU64::new(1),
        });
        let mut kernels = self.kernels.lock().await;
        // A process can use much memory, so only the projects with a cell that runs keep theirs.
        kernels.retain(|_, other| other.stdout.try_lock().is_err());
        kernels.insert(project_id, kernel.clone());
        Ok(kernel)
    }

    /// Writes the versions of the packages of Datara. A package of the user must work with them.
    async fn constraints(&self, uv: &Path) -> Result<PathBuf, DomainError> {
        let file = self.packages.join("constraints.txt");
        std::fs::create_dir_all(&self.packages)
            .map_err(|e| internal().with_detail(e.to_string()))?;
        let mut command = Command::new(uv);
        quiet(&mut command)
            .args(["export", "--frozen", "--no-dev", "--no-hashes"])
            .args(["--no-emit-project", "--quiet", "--project"])
            .arg(&self.worker.worker_dir)
            .arg("--output-file")
            .arg(&file);
        finish(command).await?;
        Ok(file)
    }
}

/// Waits for a `uv` command. The message has the reason that `uv` gives.
async fn finish(mut command: Command) -> Result<(), DomainError> {
    command
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    let output = tokio::time::timeout(SYNC_TIMEOUT, command.output())
        .await
        .map_err(|_| unavailable("The installation took too long."))?
        .map_err(|e| unavailable("uv did not start.").with_detail(e.to_string()))?;
    if output.status.success() {
        return Ok(());
    }
    let reason: String = String::from_utf8_lossy(&output.stderr)
        .replace(['╰', '─', '▶', '×', '│', '├'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(600)
        .collect();
    Err(DomainError::new(
        ErrorCode::ValidationFailed,
        format!("The package was not installed. {reason}"),
    ))
}

impl NotebookEngine for PythonNotebooks {
    async fn run(
        &self,
        project_id: ProjectId,
        folder: &Path,
        tables: &BTreeMap<String, PathBuf>,
        work: &CellWork,
        on_output: OnOutput<'_>,
    ) -> Result<CellResult, DomainError> {
        let mut request = match work {
            CellWork::Code(code) => serde_json::json!({ "operation": "run", "code": code }),
            CellWork::Load { path, variable } => {
                serde_json::json!({ "operation": "load", "path": path, "variable": variable })
            }
            CellWork::Save { variable, name } => {
                serde_json::json!({ "operation": "save", "variable": variable, "name": name })
            }
        };
        request["tables"] = serde_json::json!(tables);
        let kernel = self.kernel(project_id, folder).await?;
        if let Some(result) = kernel.run(request, on_output).await {
            return Ok(result);
        }
        let mut kernels = self.kernels.lock().await;
        if kernels
            .get(&project_id)
            .is_some_and(|current| Arc::ptr_eq(current, &kernel))
        {
            kernels.remove(&project_id);
        }
        let status = kernel.child.lock().await.try_wait().ok().flatten();
        tracing::warn!(?status, "the process of a notebook stopped");
        Err(unavailable(STOPPED))
    }

    async fn interrupt(&self, project_id: ProjectId) {
        let kernel = self.kernels.lock().await.get(&project_id).cloned();
        if let Some(kernel) = kernel {
            // A process that stopped has nothing to interrupt.
            let _ = kernel
                .write(&serde_json::json!({ "operation": "interrupt" }))
                .await;
        }
    }

    async fn stop(&self, project_id: ProjectId) {
        let kernel = self.kernels.lock().await.remove(&project_id);
        if let Some(kernel) = kernel {
            // The end of the process frees its files, for example before the project is deleted.
            // On Windows, `python.exe` of the environment starts the real process, which ends a
            // moment later. Its output closes at that time.
            let end = async {
                let _ = kernel.child.lock().await.kill().await;
                let mut stdout = kernel.stdout.lock().await;
                let _ = tokio::io::copy(&mut *stdout, &mut tokio::io::sink()).await;
            };
            let _ = tokio::time::timeout(Duration::from_secs(5), end).await;
        }
    }

    async fn state(&self, project_id: ProjectId) -> Option<NotebookState> {
        let kernel = self.kernels.lock().await.get(&project_id).cloned()?;
        let running = kernel.stdout.try_lock().is_err();
        let variables = kernel.variables.lock().map(|v| v.clone()).ok()?;
        Some(NotebookState { running, variables })
    }

    async fn packages(&self) -> Vec<String> {
        let Ok(entries) = std::fs::read_dir(&self.packages) else {
            return Vec::new();
        };
        let mut packages: Vec<String> = entries
            .flatten()
            // `uv` marks the packages that the user asked for. The others are their dependencies.
            .filter(|entry| entry.path().join("REQUESTED").exists())
            .filter_map(|entry| {
                let name = entry.file_name().into_string().ok()?;
                Some(name.strip_suffix(".dist-info")?.replacen('-', " ", 1))
            })
            .collect();
        packages.sort();
        packages
    }

    async fn install(&self, package: &str) -> Result<(), DomainError> {
        let uv = self.worker.prepare().await?;
        let constraints = self.constraints(&uv).await?;
        let mut command = Command::new(uv);
        quiet(&mut command)
            .args(["pip", "install", "--quiet", "--python"])
            .arg(self.worker.python())
            .arg("--target")
            .arg(&self.packages)
            .arg("--constraint")
            .arg(constraints)
            .arg(package);
        finish(command).await
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex as StdMutex;

    use super::*;

    fn code(text: &str) -> CellWork {
        CellWork::Code(text.to_owned())
    }

    /// Runs the real process when `uv` is installed. CI installs `uv`.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_project_keeps_its_variables_until_its_process_stops() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../runtimes/python/worker");
        let temp = tempfile::tempdir().unwrap();
        let worker = PythonWorker::new(root, temp.path().join("env"));
        let notebooks = PythonNotebooks::new(worker.clone(), temp.path().join("packages"));
        if worker.uv().await.is_none() {
            eprintln!("skipped: uv is not installed");
            return;
        }
        let project = ProjectId::new();
        let folder = temp.path().join("notebook");
        let outputs = Arc::new(StdMutex::new(Vec::new()));
        let run = |work: CellWork| {
            let (notebooks, folder, outputs) = (notebooks.clone(), folder.clone(), outputs.clone());
            async move {
                notebooks
                    .run(project, &folder, &BTreeMap::new(), &work, &|output| {
                        outputs.lock().unwrap().push(output);
                    })
                    .await
            }
        };
        assert_eq!(notebooks.state(project).await, None);
        assert!(run(code("a = 41")).await.unwrap().ok);
        let result = run(code("a + 1")).await.unwrap();
        assert_eq!(result.variables[0].name, "a");
        let output = outputs.lock().unwrap().pop().unwrap();
        assert!(matches!(output, CellOutput::Text { text, .. } if text == "42\n"));

        // A stop goes to the process while a cell runs.
        let long = tokio::spawn(run(code("while True:\n    pass")));
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert!(notebooks.state(project).await.unwrap().running);
        notebooks.interrupt(project).await;
        assert!(!long.await.unwrap().unwrap().ok);
        assert!(run(code("a")).await.unwrap().ok);

        // A process that ends gives a clear error, and the next cell has a new process.
        let error = run(code("import os\nos._exit(3)")).await.unwrap_err();
        assert_eq!(
            (error.code(), error.message()),
            (ErrorCode::WorkerUnavailable, STOPPED)
        );
        assert!(!run(code("a")).await.unwrap().ok);

        // A process with a cell that never ends stops too.
        let long = tokio::spawn(run(code("while True:\n    pass")));
        tokio::time::sleep(Duration::from_secs(1)).await;
        notebooks.stop(project).await;
        assert!(long.await.unwrap().is_err());
        assert_eq!(notebooks.state(project).await, None);

        // The packages of the user go to their own folder.
        assert_eq!(notebooks.packages().await, Vec::<String>::new());
        let error = notebooks.install("numpy==1.0").await.unwrap_err();
        assert_eq!(error.code(), ErrorCode::ValidationFailed);
        assert!(error.message().contains("numpy"), "{}", error.message());
    }
}
