//! SQLite implementation of [`FlowRepository`].

use datara_domain::error::DomainError;
use datara_domain::flow::{FlowRepository, ProjectSchedule, RefreshRun};
use datara_shared::ids::{DatasetId, ProjectId};
use sqlx::sqlite::SqliteRow;
use sqlx::{Row, SqlitePool};

use super::visual_repository::{json, parse, text};
use super::{format_timestamp, parse_timestamp, storage_error};

/// The runs that a project keeps, and the runs that the application reads.
const KEPT_RUNS: i64 = 5_000;
const READ_RUNS: i64 = 500;

/// Stores the record of the refreshes in `refresh_runs` and the schedules in `schedules`.
#[derive(Debug, Clone)]
pub struct SqliteFlowRepository {
    pool: SqlitePool,
}

impl SqliteFlowRepository {
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }
}

/// Deletes a version that no other record uses. `?1` is its id.
const DELETE_UNUSED: &str = "DELETE FROM dataset_versions WHERE id = ?1 \
     AND NOT EXISTS (SELECT 1 FROM datasets WHERE current_version_id = ?1) \
     AND NOT EXISTS (SELECT 1 FROM dataset_versions v WHERE v.parent_version_id = ?1 OR v.recipe LIKE '%' || ?1 || '%') \
     AND NOT EXISTS (SELECT 1 FROM analyses WHERE version_id = ?1 OR steps LIKE '%' || ?1 || '%') \
     AND NOT EXISTS (SELECT 1 FROM models WHERE version_id = ?1 OR steps LIKE '%' || ?1 || '%') \
     AND NOT EXISTS (SELECT 1 FROM charts WHERE version_id = ?1) \
     RETURNING storage_uri";

impl FlowRepository for SqliteFlowRepository {
    async fn save_run(&self, run: &RefreshRun) -> Result<(), DomainError> {
        let changes = serde_json::to_string(&run.changes).map_err(|e| storage_error(&e))?;
        let status = serde_json::to_value(run.status).map_err(|e| storage_error(&e))?;
        sqlx::query(
            "INSERT INTO refresh_runs (project_id, dataset_id, scheduled, status, attempts, row_count, \
             message, changes, version_id, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(run.project_id.to_string())
        .bind(run.dataset_id.to_string())
        .bind(run.scheduled)
        .bind(status.as_str())
        .bind(i64::from(run.attempts))
        .bind(run.row_count.map(|n| i64::try_from(n).unwrap_or(i64::MAX)))
        .bind(&run.message)
        .bind(changes)
        .bind(run.version_id.map(|id| id.to_string()))
        .bind(format_timestamp(run.started_at))
        .bind(format_timestamp(run.finished_at))
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        sqlx::query(
            "DELETE FROM refresh_runs WHERE project_id = ?1 AND id <= \
             (SELECT id FROM refresh_runs WHERE project_id = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)",
        )
        .bind(run.project_id.to_string())
        .bind(KEPT_RUNS)
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn runs(&self, project_id: ProjectId) -> Result<Vec<RefreshRun>, DomainError> {
        sqlx::query(
            "SELECT project_id, dataset_id, scheduled, status, attempts, row_count, message, changes, \
             version_id, started_at, finished_at FROM refresh_runs WHERE project_id = ? \
             ORDER BY id DESC LIMIT ?",
        )
        .bind(project_id.to_string())
        .bind(READ_RUNS)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?
        .iter()
        .map(run_from_row)
        .collect()
    }

    async fn remove_scheduled_versions(
        &self,
        dataset_id: DatasetId,
        keep: u32,
    ) -> Result<Vec<String>, DomainError> {
        let mut tx = self.pool.begin().await.map_err(|e| storage_error(&e))?;
        let old = sqlx::query(
            "SELECT v.id, v.parent_version_id, v.version_number FROM refresh_runs r \
             JOIN dataset_versions v ON v.id = r.version_id \
             WHERE r.dataset_id = ? AND r.scheduled = 1 ORDER BY r.id DESC LIMIT -1 OFFSET ?",
        )
        .bind(dataset_id.to_string())
        .bind(i64::from(keep))
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| storage_error(&e))?;
        let mut files = Vec::new();
        for row in &old {
            let deleted: Option<String> = sqlx::query_scalar(DELETE_UNUSED)
                .bind(text(row, "id")?)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| storage_error(&e))?;
            let Some(file) = deleted else { continue };
            files.push(file);
            // The source rows that the same refresh saved have the number before. Another parent can
            // be a version of the user, for example the import.
            let parent: Option<String> = sqlx::query_scalar(
                "SELECT id FROM dataset_versions WHERE id = ? AND version_number = ? - 1",
            )
            .bind(
                row.try_get::<Option<String>, _>("parent_version_id")
                    .map_err(|e| storage_error(&e))?,
            )
            .bind(
                row.try_get::<i64, _>("version_number")
                    .map_err(|e| storage_error(&e))?,
            )
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| storage_error(&e))?;
            let deleted: Option<String> = sqlx::query_scalar(DELETE_UNUSED)
                .bind(parent)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| storage_error(&e))?;
            files.extend(deleted);
        }
        tx.commit().await.map_err(|e| storage_error(&e))?;
        Ok(files)
    }

    async fn schedule(
        &self,
        project_id: ProjectId,
    ) -> Result<Option<ProjectSchedule>, DomainError> {
        sqlx::query("SELECT project_id, schedule, last FROM schedules WHERE project_id = ?")
            .bind(project_id.to_string())
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| storage_error(&e))?
            .as_ref()
            .map(schedule_from_row)
            .transpose()
    }

    async fn schedules(&self) -> Result<Vec<ProjectSchedule>, DomainError> {
        sqlx::query("SELECT project_id, schedule, last FROM schedules")
            .fetch_all(&self.pool)
            .await
            .map_err(|e| storage_error(&e))?
            .iter()
            .map(schedule_from_row)
            .collect()
    }

    async fn save_schedule(&self, schedule: &ProjectSchedule) -> Result<(), DomainError> {
        let body = serde_json::to_string(&schedule.schedule).map_err(|e| storage_error(&e))?;
        sqlx::query(
            "INSERT INTO schedules (project_id, schedule, last) VALUES (?, ?, ?) \
             ON CONFLICT (project_id) DO UPDATE SET schedule = excluded.schedule, last = excluded.last",
        )
        .bind(schedule.project_id.to_string())
        .bind(body)
        .bind(format_timestamp(schedule.last))
        .execute(&self.pool)
        .await
        .map_err(|e| storage_error(&e))?;
        Ok(())
    }

    async fn delete_schedule(&self, project_id: ProjectId) -> Result<(), DomainError> {
        sqlx::query("DELETE FROM schedules WHERE project_id = ?")
            .bind(project_id.to_string())
            .execute(&self.pool)
            .await
            .map_err(|e| storage_error(&e))?;
        Ok(())
    }
}

fn run_from_row(row: &SqliteRow) -> Result<RefreshRun, DomainError> {
    let status = serde_json::Value::String(text(row, "status")?);
    let rows: Option<i64> = row.try_get("row_count").map_err(|e| storage_error(&e))?;
    let attempts: i64 = row.try_get("attempts").map_err(|e| storage_error(&e))?;
    let version: Option<String> = row.try_get("version_id").map_err(|e| storage_error(&e))?;
    Ok(RefreshRun {
        project_id: parse(row, "project_id")?,
        dataset_id: parse(row, "dataset_id")?,
        scheduled: row.try_get("scheduled").map_err(|e| storage_error(&e))?,
        status: serde_json::from_value(status).map_err(|e| storage_error(&e))?,
        attempts: u32::try_from(attempts).map_err(|e| storage_error(&e))?,
        row_count: rows.and_then(|n| u64::try_from(n).ok()),
        message: row.try_get("message").map_err(|e| storage_error(&e))?,
        changes: json(row, "changes")?,
        version_id: version
            .map(|id| id.parse().map_err(|e| storage_error(&e)))
            .transpose()?,
        started_at: parse_timestamp(&text(row, "started_at")?)?,
        finished_at: parse_timestamp(&text(row, "finished_at")?)?,
    })
}

fn schedule_from_row(row: &SqliteRow) -> Result<ProjectSchedule, DomainError> {
    Ok(ProjectSchedule {
        project_id: parse(row, "project_id")?,
        schedule: json(row, "schedule")?,
        last: parse_timestamp(&text(row, "last")?)?,
    })
}

#[cfg(test)]
mod tests {
    use datara_domain::dataset::{DatasetRepository, DatasetVersion};
    use datara_domain::flow::{ColumnChange, RunStatus, Schedule};
    use datara_domain::project::{Project, ProjectName, ProjectRepository};
    use datara_shared::ids::DatasetVersionId;
    use jiff::Timestamp;

    use super::*;
    use crate::sqlite::dataset_repository::tests::records;
    use crate::sqlite::{SqliteDatasetRepository, SqliteProjectRepository, open_in_memory};

    #[tokio::test]
    async fn runs_and_schedules_are_saved_and_old_scheduled_versions_go() {
        let pool = open_in_memory().await.unwrap();
        let at = |hour: i64| Timestamp::from_second(1_790_000_000 + hour * 3600).unwrap();
        let project = Project::new(ProjectName::parse("Sales").unwrap(), None, at(0));
        SqliteProjectRepository::new(pool.clone())
            .create(&project)
            .await
            .unwrap();
        let datasets = SqliteDatasetRepository::new(pool.clone());
        let (source, dataset, first) = records(project.id);
        datasets
            .register(&source, &dataset, &first, &[])
            .await
            .unwrap();
        let flows = SqliteFlowRepository::new(pool.clone());

        // Each refresh makes a version with the source rows and a version with the steps.
        let mut results = Vec::new();
        for hour in 1..=6 {
            let version = |number: u32, parent: Option<DatasetVersionId>| {
                let id = DatasetVersionId::new();
                DatasetVersion {
                    id,
                    version_number: number,
                    storage_uri: format!("{number}.parquet"),
                    parent_version_id: parent,
                    created_at: at(hour),
                    ..first.clone()
                }
            };
            let number = u32::try_from(hour).unwrap() * 2;
            let raw = version(number, None);
            // The refresh of hour 2 reads the rows of the import again, as a merge step needs.
            let parent = if hour == 2 { first.id } else { raw.id };
            let result = version(number + 1, Some(parent));
            if hour != 2 {
                datasets.add_version(&raw, &[], "h").await.unwrap();
            }
            datasets.add_version(&result, &[], "h").await.unwrap();
            let run = RefreshRun {
                project_id: project.id,
                dataset_id: dataset.id,
                // The user started the first refresh.
                scheduled: hour > 1,
                status: RunStatus::Completed,
                attempts: 2,
                row_count: Some(42),
                message: None,
                changes: vec![ColumnChange::Added {
                    column: "city".into(),
                }],
                version_id: Some(result.id),
                started_at: at(hour),
                finished_at: at(hour),
            };
            flows.save_run(&run).await.unwrap();
            assert_eq!(flows.runs(project.id).await.unwrap()[0], run);
            results.push(result.id);
        }
        // An analysis uses the result of hour 3.
        sqlx::query(
            "INSERT INTO analyses (id, project_id, dataset_id, version_id, test, steps, result, created_at) \
             VALUES ('a', ?, ?, ?, '{}', '[]', '{}', '')",
        )
        .bind(project.id.to_string())
        .bind(dataset.id.to_string())
        .bind(results[2].to_string())
        .execute(&pool)
        .await
        .unwrap();

        let files = flows
            .remove_scheduled_versions(dataset.id, 2)
            .await
            .unwrap();
        // Hours 5 and 6 are new. Hour 1 is of the user. The import stays.
        assert_eq!(files, ["9.parquet", "8.parquet", "5.parquet"]);
        let left = datasets.versions(dataset.id).await.unwrap();
        let numbers: Vec<u32> = left.iter().map(|v| v.version_number).collect();
        assert_eq!(numbers, [13, 12, 11, 10, 7, 6, 3, 2, 1]);
        let files = flows
            .remove_scheduled_versions(dataset.id, 2)
            .await
            .unwrap();
        assert!(files.is_empty());

        let mut schedule = ProjectSchedule {
            project_id: project.id,
            schedule: Schedule::Minutes { minutes: 60 },
            last: at(1),
        };
        flows.save_schedule(&schedule).await.unwrap();
        schedule.last = at(2);
        flows.save_schedule(&schedule).await.unwrap();
        assert_eq!(
            flows.schedules().await.unwrap(),
            std::slice::from_ref(&schedule)
        );
        assert_eq!(flows.schedule(project.id).await.unwrap(), Some(schedule));
        flows.delete_schedule(project.id).await.unwrap();
        assert_eq!(flows.schedule(project.id).await.unwrap(), None);
    }
}
