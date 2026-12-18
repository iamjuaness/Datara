//! SQLite implementation of [`JobRepository`].

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::job::{Job, JobRepository, JobStatus};
use datara_shared::ids::{JobId, ProjectId};
use jiff::Timestamp;
use sqlx::sqlite::SqliteRow;
use sqlx::{Row, SqlitePool};

use super::{format_timestamp, parse_timestamp, storage_error};

/// The number of jobs that [`JobRepository::list`] returns.
const LIST_LIMIT: i64 = 50;

/// Stores jobs in the `jobs` table.
#[derive(Debug, Clone)]
pub struct SqliteJobRepository {
    pool: SqlitePool,
}

impl SqliteJobRepository {
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

/// The `jobs` columns in [`job_from_row`] order. A macro, because sqlx needs static SQL text.
macro_rules! columns {
    () => {
        "id, project_id, operation, label, status, progress, message, error_code, \
         result_ref, created_at, started_at, finished_at"
    };
}

impl JobRepository for SqliteJobRepository {
    async fn save(&self, job: &Job) -> Result<(), DomainError> {
        sqlx::query(concat!(
            "INSERT INTO jobs (",
            columns!(),
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT (id) DO UPDATE SET status = excluded.status, \
             progress = excluded.progress, message = excluded.message, \
             error_code = excluded.error_code, result_ref = excluded.result_ref, \
             started_at = excluded.started_at, finished_at = excluded.finished_at"
        ))
        .bind(job.id.to_string())
        .bind(job.project_id.to_string())
        .bind(&job.operation)
        .bind(&job.label)
        .bind(job.status.as_str())
        .bind(job.progress.map(f64::from))
        .bind(&job.message)
        .bind(job.error_code.map(ErrorCode::as_str))
        .bind(&job.result_ref)
        .bind(format_timestamp(job.created_at))
        .bind(job.started_at.map(format_timestamp))
        .bind(job.finished_at.map(format_timestamp))
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn get(&self, id: JobId) -> Result<Option<Job>, DomainError> {
        sqlx::query(concat!("SELECT ", columns!(), " FROM jobs WHERE id = ?"))
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| storage_error(&e))?
            .as_ref()
            .map(job_from_row)
            .transpose()
    }

    async fn list(&self, project_id: ProjectId) -> Result<Vec<Job>, DomainError> {
        // shortcut: only the newest jobs. Add paging when the UI shows a full history.
        sqlx::query(concat!(
            "SELECT ",
            columns!(),
            " FROM jobs WHERE project_id = ? ORDER BY created_at DESC, id DESC LIMIT ?"
        ))
        .bind(project_id.to_string())
        .bind(LIST_LIMIT)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?
        .iter()
        .map(job_from_row)
        .collect()
    }

    async fn interrupt_unfinished(
        &self,
        message: &str,
        now: Timestamp,
    ) -> Result<u64, DomainError> {
        let result = sqlx::query(
            "UPDATE jobs SET status = ?, message = ?, error_code = ?, finished_at = ? \
             WHERE status IN (?, ?)",
        )
        .bind(JobStatus::Failed.as_str())
        .bind(message)
        .bind(ErrorCode::InternalError.as_str())
        .bind(format_timestamp(now))
        .bind(JobStatus::Pending.as_str())
        .bind(JobStatus::Running.as_str())
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(result.rows_affected())
    }
}

fn job_from_row(row: &SqliteRow) -> Result<Job, DomainError> {
    let text = |name: &str| {
        row.try_get::<String, _>(name)
            .map_err(|e| storage_error(&e))
    };
    let optional = |name: &str| {
        row.try_get::<Option<String>, _>(name)
            .map_err(|e| storage_error(&e))
    };
    let time = |name: &str| optional(name)?.as_deref().map(parse_timestamp).transpose();
    let status = text("status")?;
    let error_code = optional("error_code")?;
    let progress: Option<f64> = row.try_get("progress").map_err(|e| storage_error(&e))?;
    Ok(Job {
        id: text("id")?.parse().map_err(|e| storage_error(&e))?,
        project_id: text("project_id")?.parse().map_err(|e| storage_error(&e))?,
        operation: text("operation")?,
        label: text("label")?,
        status: JobStatus::parse(&status)
            .ok_or_else(|| storage_error(&format!("unknown job status {status}")))?,
        #[expect(clippy::cast_possible_truncation, reason = "progress is from 0 to 1")]
        progress: progress.map(|p| p as f32),
        message: optional("message")?,
        error_code: error_code
            .map(|code| {
                ErrorCode::parse(&code)
                    .ok_or_else(|| storage_error(&format!("unknown error code {code}")))
            })
            .transpose()?,
        result_ref: optional("result_ref")?,
        created_at: parse_timestamp(&text("created_at")?)?,
        started_at: time("started_at")?,
        finished_at: time("finished_at")?,
    })
}

#[cfg(test)]
mod tests {
    use datara_domain::project::{Project, ProjectName, ProjectRepository};

    use super::*;
    use crate::sqlite::{SqliteProjectRepository, open_in_memory};

    async fn fixture() -> (SqliteProjectRepository, SqliteJobRepository, Project) {
        let pool = open_in_memory().await.unwrap();
        let projects = SqliteProjectRepository::new(pool.clone());
        let project = Project::new(ProjectName::parse("Sales").unwrap(), None, Timestamp::now());
        projects.create(&project).await.unwrap();
        (projects, SqliteJobRepository::new(pool), project)
    }

    fn at(text: &str) -> Timestamp {
        text.parse().unwrap()
    }

    #[tokio::test]
    async fn save_inserts_then_updates() {
        let (_, jobs, project) = fixture().await;
        let mut job = Job::new(
            project.id,
            "dataset.import",
            "Import a.csv",
            at("2026-12-18T10:00:00Z"),
        );
        jobs.save(&job).await.unwrap();
        assert_eq!(jobs.get(job.id).await.unwrap(), Some(job.clone()));

        job.start(at("2026-12-18T10:00:01Z"));
        job.report(0.5, "Converting".into());
        jobs.save(&job).await.unwrap();
        job.fail(
            at("2026-12-18T10:00:02Z"),
            &DomainError::new(ErrorCode::ImportFailed, "The file could not be read."),
        );
        jobs.save(&job).await.unwrap();
        assert_eq!(jobs.get(job.id).await.unwrap(), Some(job.clone()));

        job.complete(at("2026-12-18T10:00:03Z"), Some("dataset-id".into()));
        jobs.save(&job).await.unwrap();
        assert_eq!(jobs.get(job.id).await.unwrap(), Some(job));
        assert_eq!(jobs.get(JobId::new()).await.unwrap(), None);
    }

    #[tokio::test]
    async fn list_is_newest_first_and_per_project() {
        let (projects, jobs, project) = fixture().await;
        let other = Project::new(ProjectName::parse("Other").unwrap(), None, Timestamp::now());
        projects.create(&other).await.unwrap();
        let old = Job::new(project.id, "op", "Old", at("2026-12-18T10:00:00Z"));
        let new = Job::new(project.id, "op", "New", at("2026-12-18T11:00:00Z"));
        let foreign = Job::new(other.id, "op", "Other", at("2026-12-18T12:00:00Z"));
        for job in [&old, &new, &foreign] {
            jobs.save(job).await.unwrap();
        }
        assert_eq!(jobs.list(project.id).await.unwrap(), vec![new, old]);

        projects.delete(other.id).await.unwrap();
        assert_eq!(jobs.get(foreign.id).await.unwrap(), None);
    }

    #[tokio::test]
    async fn interrupt_unfinished_fails_only_open_jobs() {
        let (_, jobs, project) = fixture().await;
        let pending = Job::new(project.id, "op", "Pending", at("2026-12-18T10:00:00Z"));
        let mut running = Job::new(project.id, "op", "Running", at("2026-12-18T10:00:00Z"));
        running.start(at("2026-12-18T10:00:01Z"));
        let mut done = Job::new(project.id, "op", "Done", at("2026-12-18T10:00:00Z"));
        done.complete(at("2026-12-18T10:00:02Z"), None);
        for job in [&pending, &running, &done] {
            jobs.save(job).await.unwrap();
        }

        let count = jobs
            .interrupt_unfinished("Stopped.", at("2026-12-18T10:05:00Z"))
            .await
            .unwrap();
        assert_eq!(count, 2);
        let failed = jobs.get(running.id).await.unwrap().unwrap();
        assert_eq!(failed.status, JobStatus::Failed);
        assert_eq!(failed.error_code, Some(ErrorCode::InternalError));
        assert_eq!(failed.message.as_deref(), Some("Stopped."));
        assert_eq!(failed.finished_at, Some(at("2026-12-18T10:05:00Z")));
        assert_eq!(jobs.get(done.id).await.unwrap(), Some(done));
    }
}
