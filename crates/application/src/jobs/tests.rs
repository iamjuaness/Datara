use std::sync::Mutex;

use jiff::Timestamp;

use super::*;

#[derive(Debug, Clone, Default)]
struct MemoryJobs(Arc<Mutex<HashMap<JobId, Job>>>);

impl JobRepository for MemoryJobs {
    async fn save(&self, job: &Job) -> Result<(), DomainError> {
        self.0.lock().unwrap().insert(job.id, job.clone());
        Ok(())
    }

    async fn get(&self, id: JobId) -> Result<Option<Job>, DomainError> {
        Ok(self.0.lock().unwrap().get(&id).cloned())
    }

    async fn list(&self, project_id: ProjectId) -> Result<Vec<Job>, DomainError> {
        let mut jobs: Vec<Job> = self
            .0
            .lock()
            .unwrap()
            .values()
            .filter(|job| job.project_id == project_id)
            .cloned()
            .collect();
        jobs.sort_by_key(|job| std::cmp::Reverse(job.created_at));
        Ok(jobs)
    }

    async fn interrupt_unfinished(
        &self,
        message: &str,
        now: Timestamp,
    ) -> Result<u64, DomainError> {
        let mut count = 0;
        for job in self.0.lock().unwrap().values_mut() {
            if !job.status.is_finished() {
                job.fail(now, &DomainError::new(ErrorCode::InternalError, message));
                count += 1;
            }
        }
        Ok(count)
    }
}

#[derive(Debug, Clone, Default)]
struct Recorder(Arc<Mutex<Vec<(JobEvent, JobId)>>>);

impl JobNotifier for Recorder {
    fn notify(&self, event: JobEvent, job: &Job) {
        self.0.lock().unwrap().push((event, job.id));
    }
}

impl Recorder {
    fn events(&self, id: JobId) -> Vec<JobEvent> {
        let events = self.0.lock().unwrap();
        events
            .iter()
            .filter(|(_, job)| *job == id)
            .map(|(event, _)| *event)
            .collect()
    }
}

struct Fixture {
    manager: JobManager<MemoryJobs, Recorder>,
    events: Recorder,
    project_id: ProjectId,
}

fn fixture(max_running: usize) -> Fixture {
    let events = Recorder::default();
    Fixture {
        manager: JobManager::new(MemoryJobs::default(), events.clone(), max_running),
        events,
        project_id: ProjectId::new(),
    }
}

impl Fixture {
    async fn submit<F, Fut>(&self, work: F) -> Job
    where
        F: FnOnce(JobContext) -> Fut + Send + 'static,
        Fut: Future<Output = Result<Option<String>, DomainError>> + Send + 'static,
    {
        self.manager
            .submit(self.project_id, "test", "Test job", work)
            .await
            .unwrap()
    }

    /// Lets the background tasks run until the job is finished.
    async fn finished(&self, id: JobId) -> Job {
        for _ in 0..10_000 {
            let job = self.manager.get(id).await.unwrap();
            if job.status.is_finished() && self.manager.inner.open().get(&id).is_none() {
                return job;
            }
            tokio::task::yield_now().await;
        }
        panic!("the job did not finish");
    }
}

#[tokio::test]
async fn a_job_runs_reports_progress_and_completes() {
    let f = fixture(2);
    let job = f
        .submit(|ctx| async move {
            ctx.report(0.5, "Half");
            tokio::task::yield_now().await;
            Ok(Some("result".to_owned()))
        })
        .await;
    assert_eq!(job.status, JobStatus::Pending);

    let job = f.finished(job.id).await;
    assert_eq!(job.status, JobStatus::Completed);
    assert_eq!(job.progress, Some(1.0));
    assert_eq!(job.result_ref.as_deref(), Some("result"));
    assert!(job.started_at.is_some() && job.finished_at.is_some());
    assert_eq!(
        f.events.events(job.id),
        [JobEvent::Started, JobEvent::Progress, JobEvent::Completed]
    );
    assert_eq!(f.manager.list(f.project_id).await.unwrap(), [job]);
}

#[tokio::test]
async fn a_work_error_fails_the_job_with_its_code() {
    let f = fixture(2);
    let job = f
        .submit(|_| async {
            Err(
                DomainError::new(ErrorCode::ImportFailed, "The file could not be read.")
                    .with_detail("C:/private/path"),
            )
        })
        .await;
    let job = f.finished(job.id).await;
    assert_eq!(job.status, JobStatus::Failed);
    assert_eq!(job.error_code, Some(ErrorCode::ImportFailed));
    assert_eq!(job.message.as_deref(), Some("The file could not be read."));
    assert_eq!(
        f.events.events(job.id),
        [JobEvent::Started, JobEvent::Failed]
    );
}

#[tokio::test]
async fn a_panic_fails_the_job_with_an_internal_error() {
    let f = fixture(2);
    let job = f.submit(|_| async { panic!("boom") }).await;
    let job = f.finished(job.id).await;
    assert_eq!(job.status, JobStatus::Failed);
    assert_eq!(job.error_code, Some(ErrorCode::InternalError));
}

#[tokio::test]
async fn cancel_stops_a_running_job_at_its_next_check() {
    let f = fixture(2);
    let job = f
        .submit(|ctx| async move {
            loop {
                ctx.check_cancelled()?;
                tokio::task::yield_now().await;
            }
        })
        .await;
    while f.manager.get(job.id).await.unwrap().status != JobStatus::Running {
        tokio::task::yield_now().await;
    }
    f.manager.cancel(job.id).await.unwrap();

    let job = f.finished(job.id).await;
    assert_eq!(job.status, JobStatus::Cancelled);
    assert_eq!(job.error_code, Some(ErrorCode::JobCancelled));
    assert_eq!(
        f.events.events(job.id),
        [JobEvent::Started, JobEvent::Cancelled]
    );
}

#[tokio::test]
async fn the_queue_limits_running_jobs_and_a_pending_job_cancels_at_once() {
    let f = fixture(1);
    let release = Arc::new(Notify::new());
    let gate = Arc::clone(&release);
    let first = f
        .submit(|_| async move {
            gate.notified().await;
            Ok(None)
        })
        .await;
    let second = f.submit(|_| async { Ok(None) }).await;
    while f.manager.get(first.id).await.unwrap().status != JobStatus::Running {
        tokio::task::yield_now().await;
    }
    for _ in 0..100 {
        tokio::task::yield_now().await;
    }
    assert_eq!(
        f.manager.get(second.id).await.unwrap().status,
        JobStatus::Pending
    );

    f.manager.cancel(second.id).await.unwrap();
    let second = f.finished(second.id).await;
    assert_eq!(second.status, JobStatus::Cancelled);
    assert_eq!(second.started_at, None);
    assert_eq!(f.events.events(second.id), [JobEvent::Cancelled]);

    release.notify_one();
    assert_eq!(f.finished(first.id).await.status, JobStatus::Completed);
}

#[tokio::test]
async fn cancel_rejects_finished_and_unknown_jobs() {
    let f = fixture(2);
    let job = f.submit(|_| async { Ok(None) }).await;
    f.finished(job.id).await;
    let err = f.manager.cancel(job.id).await.unwrap_err();
    assert_eq!(err.code(), ErrorCode::ValidationFailed);
    let err = f.manager.cancel(JobId::new()).await.unwrap_err();
    assert_eq!(err.code(), ErrorCode::JobNotFound);
}

#[tokio::test]
async fn recover_fails_the_jobs_of_a_previous_run() {
    let jobs = MemoryJobs::default();
    let old = Job::new(ProjectId::new(), "test", "Old", Timestamp::UNIX_EPOCH);
    jobs.save(&old).await.unwrap();
    let manager = JobManager::new(jobs, Recorder::default(), 2);

    assert_eq!(manager.recover().await.unwrap(), 1);
    let old = manager.get(old.id).await.unwrap();
    assert_eq!(old.status, JobStatus::Failed);
    assert_eq!(old.message.as_deref(), Some(INTERRUPTED_MESSAGE));
}
