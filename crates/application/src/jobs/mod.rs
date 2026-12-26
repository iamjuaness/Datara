//! The job manager: a queue of background jobs with status, progress, cancellation,
//! errors and history (spec 5.6, 11.7).

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::job::{Job, JobRepository, JobStatus};
use datara_shared::ids::{JobId, ProjectId};
use datara_shared::redact::redact_home;
use tokio::sync::{Notify, Semaphore, mpsc};

/// The number of jobs that run at the same time. Other jobs wait in the queue.
pub const MAX_RUNNING_JOBS: usize = 2;

/// The message of a job that the app could not finish because it closed.
pub const INTERRUPTED_MESSAGE: &str = "The app closed before the job finished.";

/// A change in a job. The UI receives it as an event (spec 6.2).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JobEvent {
    Started,
    Progress,
    Completed,
    Failed,
    Cancelled,
}

impl JobEvent {
    /// Returns the event name, for example `job:started`.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Started => "job:started",
            Self::Progress => "job:progress",
            Self::Completed => "job:completed",
            Self::Failed => "job:failed",
            Self::Cancelled => "job:cancelled",
        }
    }

    const fn finished(status: JobStatus) -> Self {
        match status {
            JobStatus::Completed => Self::Completed,
            JobStatus::Cancelled => Self::Cancelled,
            JobStatus::Pending | JobStatus::Running | JobStatus::Failed => Self::Failed,
        }
    }
}

/// Sends job changes to the UI. The desktop app implements it with Tauri events.
pub trait JobNotifier: Send + Sync + 'static {
    fn notify(&self, event: JobEvent, job: &Job);
}

/// The link between a running job and the job manager.
///
/// The work calls [`JobContext::check_cancelled`] between its steps and
/// [`JobContext::report`] to show its progress.
#[derive(Debug)]
pub struct JobContext {
    cancel: Arc<CancelSignal>,
    progress: Option<mpsc::UnboundedSender<(f32, String)>>,
    /// The part of the job that this context reports, and the text before its messages.
    start: f32,
    size: f32,
    prefix: String,
}

impl JobContext {
    /// Returns a context that is not attached to a job. Use it in tests.
    #[must_use]
    pub fn detached() -> Self {
        Self {
            cancel: Arc::default(),
            progress: None,
            start: 0.0,
            size: 1.0,
            prefix: String::new(),
        }
    }

    /// Returns a context for one part of the work. Its progress goes from `start` to `start + size`,
    /// and `prefix` goes before its messages.
    #[must_use]
    pub fn part(&self, start: f32, size: f32, prefix: &str) -> Self {
        Self {
            cancel: Arc::clone(&self.cancel),
            progress: self.progress.clone(),
            start: self.start + start * self.size,
            size: size * self.size,
            prefix: format!("{}{prefix}", self.prefix),
        }
    }

    /// Returns `JOB_CANCELLED` if the user cancelled the job. The work must stop and
    /// remove its partial results.
    ///
    /// # Errors
    ///
    /// `JOB_CANCELLED`.
    pub fn check_cancelled(&self) -> Result<(), DomainError> {
        if self.cancel.requested.load(Ordering::Acquire) {
            Err(cancelled_error())
        } else {
            Ok(())
        }
    }

    /// Waits until the user cancels the job. Use it in a `select!` with long work:
    /// the drop of the other branch stops the work.
    pub async fn cancelled(&self) {
        while !self.cancel.requested.load(Ordering::Acquire) {
            self.cancel.notify.notified().await;
        }
    }

    /// Sets the progress, from 0 to 1, and the current step.
    pub fn report(&self, progress: f32, message: impl Into<String>) {
        if let Some(sender) = &self.progress {
            // The manager stops to listen when the work ends. A late value has no effect.
            let message = format!("{}{}", self.prefix, message.into());
            let _ = sender.send((self.start + progress * self.size, message));
        }
    }
}

#[derive(Debug, Default)]
struct CancelSignal {
    requested: AtomicBool,
    notify: Notify,
}

impl CancelSignal {
    fn request(&self) {
        self.requested.store(true, Ordering::Release);
        // `notify_one` keeps the signal if the job does not wait yet.
        self.notify.notify_one();
    }
}

/// Runs jobs in the background and stores their state with a [`JobRepository`].
#[derive(Debug)]
pub struct JobManager<J, N> {
    inner: Arc<Inner<J, N>>,
}

impl<J, N> Clone for JobManager<J, N> {
    fn clone(&self) -> Self {
        Self {
            inner: Arc::clone(&self.inner),
        }
    }
}

#[derive(Debug)]
struct Inner<J, N> {
    jobs: J,
    notifier: N,
    queue: Semaphore,
    open: Mutex<HashMap<JobId, Arc<CancelSignal>>>,
}

impl<J: JobRepository + 'static, N: JobNotifier> JobManager<J, N> {
    /// Creates a manager that runs at most `max_running` jobs at the same time.
    #[must_use]
    pub fn new(jobs: J, notifier: N, max_running: usize) -> Self {
        Self {
            inner: Arc::new(Inner {
                jobs,
                notifier,
                queue: Semaphore::new(max_running.max(1)),
                open: Mutex::default(),
            }),
        }
    }

    /// Marks the jobs of a previous run as failed. Call it once at start, before the first job.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn recover(&self) -> Result<u64, DomainError> {
        self.inner
            .jobs
            .interrupt_unfinished(INTERRUPTED_MESSAGE, crate::now())
            .await
    }

    /// Stores a pending job and runs `work` in the background when the queue has space.
    /// `work` returns an optional reference to its result, for example a dataset ID.
    /// Call it from inside a Tokio runtime.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR` if the job cannot be stored. Errors of `work` go to the job, not to the caller.
    pub async fn submit<F, Fut>(
        &self,
        project_id: ProjectId,
        operation: &str,
        label: &str,
        work: F,
    ) -> Result<Job, DomainError>
    where
        F: FnOnce(JobContext) -> Fut + Send + 'static,
        Fut: Future<Output = Result<Option<String>, DomainError>> + Send + 'static,
    {
        let job = Job::new(project_id, operation, label, crate::now());
        self.inner.jobs.save(&job).await?;
        let cancel = Arc::new(CancelSignal::default());
        self.inner.open().insert(job.id, Arc::clone(&cancel));
        tokio::spawn(Arc::clone(&self.inner).run(job.clone(), cancel, work));
        Ok(job)
    }

    /// # Errors
    ///
    /// `JOB_NOT_FOUND` or `STORAGE_ERROR`.
    pub async fn get(&self, id: JobId) -> Result<Job, DomainError> {
        self.inner
            .jobs
            .get(id)
            .await?
            .ok_or_else(|| DomainError::new(ErrorCode::JobNotFound, "The job does not exist."))
    }

    /// Returns the newest jobs of a project, newest first.
    ///
    /// # Errors
    ///
    /// `STORAGE_ERROR`.
    pub async fn list(&self, project_id: ProjectId) -> Result<Vec<Job>, DomainError> {
        self.inner.jobs.list(project_id).await
    }

    /// Asks a pending or running job to stop. A pending job stops at once. A running job
    /// stops at its next check, then removes its partial results.
    ///
    /// # Errors
    ///
    /// `JOB_NOT_FOUND`, `VALIDATION_FAILED` for a finished job, or `STORAGE_ERROR`.
    pub async fn cancel(&self, id: JobId) -> Result<(), DomainError> {
        let job = self.get(id).await?;
        let signal = self.inner.open().get(&id).cloned();
        match signal {
            Some(signal) if !job.status.is_finished() => {
                signal.request();
                Ok(())
            }
            _ => Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The job is already finished.",
            )),
        }
    }
}

impl<J: JobRepository, N: JobNotifier> Inner<J, N> {
    fn open(&self) -> std::sync::MutexGuard<'_, HashMap<JobId, Arc<CancelSignal>>> {
        // The map stays valid if a thread panics while it holds the lock.
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    async fn run<F, Fut>(self: Arc<Self>, mut job: Job, cancel: Arc<CancelSignal>, work: F)
    where
        F: FnOnce(JobContext) -> Fut + Send + 'static,
        Fut: Future<Output = Result<Option<String>, DomainError>> + Send + 'static,
    {
        let result = self.execute(&mut job, &cancel, work).await;
        match result {
            Ok(result_ref) => job.complete(crate::now(), result_ref),
            Err(err) => {
                if err.code() != ErrorCode::JobCancelled {
                    let detail = err.detail().unwrap_or_else(|| err.message());
                    let detail = redact_home(detail, std::env::home_dir().as_deref());
                    tracing::warn!(job = %job.id, code = err.code().as_str(), %detail, "a job failed");
                }
                job.fail(crate::now(), &err);
            }
        }
        self.store(&job, JobEvent::finished(job.status)).await;
        self.open().remove(&job.id);
    }

    async fn execute<F, Fut>(
        &self,
        job: &mut Job,
        cancel: &Arc<CancelSignal>,
        work: F,
    ) -> Result<Option<String>, DomainError>
    where
        F: FnOnce(JobContext) -> Fut + Send + 'static,
        Fut: Future<Output = Result<Option<String>, DomainError>> + Send + 'static,
    {
        let context = JobContext {
            cancel: Arc::clone(cancel),
            ..JobContext::detached()
        };
        let _permit = tokio::select! {
            permit = self.queue.acquire() => permit.map_err(|e| internal_error(&e))?,
            () = cancel.notify.notified() => return Err(cancelled_error()),
        };
        context.check_cancelled()?;

        job.start(crate::now());
        self.store(job, JobEvent::Started).await;
        let (sender, mut receiver) = mpsc::unbounded_channel();
        let context = JobContext {
            progress: Some(sender),
            ..context
        };
        // A separate task turns a panic in the work into a failed job.
        let mut task = tokio::spawn(work(context));
        loop {
            tokio::select! {
                result = &mut task => return result.map_err(|e| internal_error(&e))?,
                Some((progress, message)) = receiver.recv() => {
                    job.report(progress, message);
                    self.store(job, JobEvent::Progress).await;
                }
            }
        }
    }

    /// Saves the job and sends the event. A failed save goes to the log only: the job continues.
    async fn store(&self, job: &Job, event: JobEvent) {
        if let Err(err) = self.jobs.save(job).await {
            let detail = err.detail().unwrap_or_else(|| err.message());
            tracing::error!(job = %job.id, %detail, "the job state could not be saved");
        }
        self.notifier.notify(event, job);
    }
}

pub(crate) fn cancelled_error() -> DomainError {
    DomainError::new(ErrorCode::JobCancelled, "The job was cancelled.")
}

fn internal_error(err: &dyn std::fmt::Display) -> DomainError {
    DomainError::new(
        ErrorCode::InternalError,
        "The job stopped because of an internal error.",
    )
    .with_detail(err.to_string())
}

#[cfg(test)]
mod tests;
