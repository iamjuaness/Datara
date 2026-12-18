use datara_shared::ids::{JobId, ProjectId};
use jiff::Timestamp;

use super::Job;
use crate::error::DomainError;

/// Stores jobs. The stored jobs are the job history.
pub trait JobRepository: Send + Sync {
    /// Inserts a job, or replaces the stored job with the same ID.
    fn save(&self, job: &Job) -> impl Future<Output = Result<(), DomainError>> + Send;

    fn get(&self, id: JobId) -> impl Future<Output = Result<Option<Job>, DomainError>> + Send;

    /// Returns the jobs of a project. The newest job is first.
    fn list(
        &self,
        project_id: ProjectId,
    ) -> impl Future<Output = Result<Vec<Job>, DomainError>> + Send;

    /// Marks all pending and running jobs as failed with `message`. The app calls this at
    /// start, because the jobs of a previous run cannot continue. Returns the number of jobs.
    fn interrupt_unfinished(
        &self,
        message: &str,
        now: Timestamp,
    ) -> impl Future<Output = Result<u64, DomainError>> + Send;
}
