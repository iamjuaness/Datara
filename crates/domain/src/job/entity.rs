use datara_shared::ids::{JobId, ProjectId};
use jiff::Timestamp;

use crate::error::{DomainError, ErrorCode};

/// The lifecycle state of a job. The text form goes to storage and IPC, for example `running`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JobStatus {
    Pending,
    Running,
    Completed,
    Failed,
    Cancelled,
}

impl JobStatus {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Running => "running",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
        }
    }

    /// Parses the text form that [`Self::as_str`] returns.
    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "pending" => Some(Self::Pending),
            "running" => Some(Self::Running),
            "completed" => Some(Self::Completed),
            "failed" => Some(Self::Failed),
            "cancelled" => Some(Self::Cancelled),
            _ => None,
        }
    }

    /// Returns `true` for a job that cannot change again.
    #[must_use]
    pub const fn is_finished(self) -> bool {
        matches!(self, Self::Completed | Self::Failed | Self::Cancelled)
    }
}

/// A background operation of a project.
#[derive(Debug, Clone, PartialEq)]
pub struct Job {
    pub id: JobId,
    pub project_id: ProjectId,
    /// The operation type, for example `dataset.import`.
    pub operation: String,
    /// A short text for the user, for example `Import ventas.csv`.
    pub label: String,
    pub status: JobStatus,
    /// From 0 to 1. `None` before the job starts.
    pub progress: Option<f32>,
    /// The current step while the job runs, or the error message after a failure.
    pub message: Option<String>,
    pub error_code: Option<ErrorCode>,
    /// A reference to the result, for example the ID of the imported dataset.
    pub result_ref: Option<String>,
    pub created_at: Timestamp,
    pub started_at: Option<Timestamp>,
    pub finished_at: Option<Timestamp>,
}

impl Job {
    /// Creates a pending job.
    #[must_use]
    pub fn new(project_id: ProjectId, operation: &str, label: &str, now: Timestamp) -> Self {
        Self {
            id: JobId::new(),
            project_id,
            operation: operation.to_owned(),
            label: label.to_owned(),
            status: JobStatus::Pending,
            progress: None,
            message: None,
            error_code: None,
            result_ref: None,
            created_at: now,
            started_at: None,
            finished_at: None,
        }
    }

    pub fn start(&mut self, now: Timestamp) {
        self.status = JobStatus::Running;
        self.progress = Some(0.0);
        self.started_at = Some(now);
    }

    /// Sets the progress, limited to the range 0 to 1, and the current step.
    pub fn report(&mut self, progress: f32, message: String) {
        self.progress = Some(if progress.is_nan() {
            0.0
        } else {
            progress.clamp(0.0, 1.0)
        });
        self.message = Some(message);
    }

    pub fn complete(&mut self, now: Timestamp, result_ref: Option<String>) {
        self.finish(JobStatus::Completed, now);
        self.progress = Some(1.0);
        self.message = None;
        self.result_ref = result_ref;
    }

    /// Ends the job. A `JOB_CANCELLED` error makes the job cancelled, other errors make it failed.
    pub fn fail(&mut self, now: Timestamp, error: &DomainError) {
        let status = if error.code() == ErrorCode::JobCancelled {
            JobStatus::Cancelled
        } else {
            JobStatus::Failed
        };
        self.finish(status, now);
        self.message = Some(error.message().to_owned());
        self.error_code = Some(error.code());
    }

    fn finish(&mut self, status: JobStatus, now: Timestamp) {
        self.status = status;
        self.finished_at = Some(now);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_text_round_trips() {
        for status in [
            JobStatus::Pending,
            JobStatus::Running,
            JobStatus::Completed,
            JobStatus::Failed,
            JobStatus::Cancelled,
        ] {
            assert_eq!(JobStatus::parse(status.as_str()), Some(status));
        }
        assert_eq!(JobStatus::parse("done"), None);
    }

    #[test]
    fn progress_stays_between_zero_and_one() {
        let mut job = Job::new(ProjectId::new(), "test", "Test", Timestamp::UNIX_EPOCH);
        job.report(1.5, "a".into());
        assert_eq!(job.progress, Some(1.0));
        job.report(-1.0, "b".into());
        assert_eq!(job.progress, Some(0.0));
        job.report(f32::NAN, "c".into());
        assert_eq!(job.progress, Some(0.0));
    }

    #[test]
    fn a_cancelled_error_cancels_the_job() {
        let mut job = Job::new(ProjectId::new(), "test", "Test", Timestamp::UNIX_EPOCH);
        job.fail(
            Timestamp::UNIX_EPOCH,
            &DomainError::new(ErrorCode::JobCancelled, "The job was cancelled."),
        );
        assert_eq!(job.status, JobStatus::Cancelled);
        job.fail(
            Timestamp::UNIX_EPOCH,
            &DomainError::new(ErrorCode::ImportFailed, "The file could not be read."),
        );
        assert_eq!(job.status, JobStatus::Failed);
        assert_eq!(job.error_code, Some(ErrorCode::ImportFailed));
    }
}
